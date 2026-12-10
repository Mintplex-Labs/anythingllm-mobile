import { generateUUID } from "@/utils/constants";
import { type IStreamEvent } from "@/utils/AiProviders/baseOpenAILikeProvider";
import { type IToolApprovalRequest } from "@/database/models/WorkspaceChat";
import i18n from "@/i18n";
import { addAutoApproval, isAutoApproved } from "./toolAutoApprovals";

/**
 * User consent gate for tool work that is slow or costly - the mobile counterpart of
 * `aibitat.requestToolApproval` in the desktop app (server/utils/agents/aibitat/plugins/websocket.js).
 *
 * Desktop asks over the websocket and waits for the frontend to answer. Here everything is
 * in-process: the request is pushed into the assistant turn as a `request_tool_approval`
 * stream event (which the chat history renders as an approve/reject card) and the card
 * answers through `respond()`. Whichever lands first settles the request exactly once:
 *  - the user tapping approve / reject
 *  - the session abort signal firing (the user stopped the reply)
 *  - the timeout elapsing
 *
 * The timeout only counts while the card is in front of the user (see `attend`). Replies keep
 * running after their thread is left, so a request can come up with nobody looking - it then waits,
 * for as long as it takes, and the countdown starts when the user opens the thread.
 *
 * Tools the user marked "always approve" on the card (see `toolAutoApprovals`) skip the card
 * entirely and resolve approved straight away.
 *
 * The outcome is echoed back into the turn as `report_tool_approval_result` so the card
 * collapses into the activity chain, and the caller gets `{ approved, message }` to hand
 * back to the model.
 */

/** How long a request stays open, once the user is looking at it, before it is treated as rejected */
export const TOOL_APPROVAL_TIMEOUT_MS = 60_000;

export type ToolApprovalResult = {
    approved: boolean;
    /** Human readable reason - suitable to return to the model as the tool result */
    message: string;
}

export const TOOL_APPROVAL_MESSAGES = {
    approved: 'User approved the tool execution.',
    autoApproved: 'Approved automatically - this ran as a scheduled job with nobody to ask.',
    alwaysApproved: 'Approved automatically - the user chose to always approve this tool.',
    rejected: 'Tool call was rejected by the user.',
    timedOut: 'Tool approval request timed out. User did not respond in time.',
    aborted: 'Session was aborted while awaiting tool approval.',
} as const;

type PendingApproval = {
    skillName: string;
    settle: (result: ToolApprovalResult) => void;
    timeoutMs: number;
    /** Approval cards showing this request right now */
    viewers: number;
    /** Running only while `viewers` is above zero */
    timer: ReturnType<typeof setTimeout> | null;
    /** When the running countdown started */
    countingFrom: number | null;
}

class ToolApprovalManager {
    static instance: ToolApprovalManager;
    private pending = new Map<string, PendingApproval>();

    constructor() {
        if (ToolApprovalManager.instance) return ToolApprovalManager.instance;
        ToolApprovalManager.instance = this;
    }

    log = (text: string, ...args: any[]) => {
        console.log(`\x1b[35m[ToolApproval] ${text}\x1b[0m`, ...args);
    }

    /**
     * Ask the user for permission before continuing with a tool. Resolves (never rejects)
     * with the outcome - callers decide what to do with a denial.
     *
     * @param skillName - what the model wants to run, shown in the card header
     * @param description - plain language explanation of what approving will do
     * @param payload - optional arguments to show in the expandable details section
     * @param streamEmitter - the tool's stream emitter, so the request lands in the current turn
     * @param signal - session abort signal; aborting settles the request as denied
     * @param timeoutMs - how long the user gets once the card is in front of them; defaults to TOOL_APPROVAL_TIMEOUT_MS
     * @param autoApprove - resolve approved right away without asking (unattended scheduled jobs - see `ToolExecutionContext.autoApproveTools`)
     */
    async request({
        skillName,
        description = null,
        payload = {},
        streamEmitter,
        signal = null,
        timeoutMs = TOOL_APPROVAL_TIMEOUT_MS,
        autoApprove = false,
    }: {
        skillName: string;
        description?: string | null;
        payload?: Record<string, any>;
        streamEmitter: (event: IStreamEvent, data: any) => void;
        signal?: AbortSignal | null;
        timeoutMs?: number;
        autoApprove?: boolean;
    }): Promise<ToolApprovalResult> {
        const requestId = generateUUID();
        if (signal?.aborted) return { approved: false, message: TOOL_APPROVAL_MESSAGES.aborted };
        if (autoApprove) {
            this.log(`Auto-approving ${skillName} (unattended run)`);
            streamEmitter('report_status', i18n.t('tools.approval.auto_approved_status', { tool: skillName }));
            return { approved: true, message: TOOL_APPROVAL_MESSAGES.autoApproved };
        }
        if (await isAutoApproved(skillName).catch(() => false)) {
            this.log(`Auto-approving ${skillName} (user chose to always approve)`);
            streamEmitter('report_status', i18n.t('tools.approval.auto_approved_status', { tool: skillName }));
            return { approved: true, message: TOOL_APPROVAL_MESSAGES.alwaysApproved };
        }
        if (signal?.aborted) return { approved: false, message: TOOL_APPROVAL_MESSAGES.aborted };

        return new Promise<ToolApprovalResult>((resolve) => {
            const settle = (result: ToolApprovalResult) => {
                const entry = this.pending.get(requestId);
                if (!entry) return; // already settled by another path
                this.pending.delete(requestId);
                if (entry.timer) clearTimeout(entry.timer);
                signal?.removeEventListener('abort', onAbort);
                this.log(`Request ${requestId} for ${skillName} settled: ${result.message}`);
                streamEmitter('report_tool_approval_result', { requestId, approved: result.approved, message: result.message });
                resolve(result);
            };

            function onAbort() {
                settle({ approved: false, message: TOOL_APPROVAL_MESSAGES.aborted });
            }

            this.pending.set(requestId, { skillName, settle, timeoutMs, viewers: 0, timer: null, countingFrom: null });
            signal?.addEventListener('abort', onAbort, { once: true });

            const request: IToolApprovalRequest = { requestId, skillName, description, payload, timeoutMs };
            streamEmitter('request_tool_approval', request);
        });
    }

    /**
     * The approval card for a request is in front of the user - run its timeout. The countdown starts
     * in full with the first card showing it and is dropped when the last one goes away (thread left,
     * app backgrounded), so the user always gets the whole time to answer once they look.
     * Returns when the countdown started, for the card's progress bar, and the function to call
     * when the card goes away.
     */
    attend(requestId: string): { startedAt: number | null; release: () => void } {
        const pending = this.pending.get(requestId);
        if (!pending) return { startedAt: null, release: () => {} };

        pending.viewers++;
        if (pending.viewers === 1 && pending.timeoutMs > 0) {
            pending.countingFrom = Date.now();
            pending.timer = setTimeout(() => {
                this.log(`Request ${requestId} for ${pending.skillName} timed out after ${pending.timeoutMs}ms`);
                pending.settle({ approved: false, message: TOOL_APPROVAL_MESSAGES.timedOut });
            }, pending.timeoutMs);
        }

        let released = false;
        const release = () => {
            if (released) return;
            released = true;
            pending.viewers--;
            if (pending.viewers > 0) return;
            if (pending.timer) clearTimeout(pending.timer);
            pending.timer = null;
            pending.countingFrom = null;
        };
        return { startedAt: pending.countingFrom, release };
    }

    /**
     * Answer an open request - called by the approval card in the chat history.
     * `always` (approvals only) remembers the tool so later requests for it skip the card.
     * Returns false when the request is unknown or already settled.
     */
    respond(requestId: string, approved: boolean, { always = false }: { always?: boolean } = {}): boolean {
        const pending = this.pending.get(requestId);
        if (!pending) return false;
        if (approved && always) {
            addAutoApproval(pending.skillName).catch((error) => this.log(`Could not save auto-approval for ${pending.skillName}`, error));
        }
        pending.settle({ approved, message: approved ? TOOL_APPROVAL_MESSAGES.approved : TOOL_APPROVAL_MESSAGES.rejected });
        return true;
    }

    /** Whether a request is still waiting on the user */
    isPending(requestId: string): boolean {
        return this.pending.has(requestId);
    }
}

export default new ToolApprovalManager();
