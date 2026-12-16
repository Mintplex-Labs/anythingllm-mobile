import { applyCodeEdits } from '@/utils/Widgets/applyEdits';
import { WidgetsNative } from '@/utils/Widgets/native';
import { WIDGET_TOOL_IDS } from '@/utils/Widgets/types';
import {
    DraftErrors,
    errorMessage,
    parseToolArgs,
    sessionWidget,
    toolResult,
    validationFailure,
    widgetsBlockedMessage,
    type StreamEmitter,
} from './shared';
import { type ToolExecutionContext } from '@/utils/ToolsManager';
import i18n from '@/i18n';

type Args = { edits?: unknown };

const DRAFT_NOTE = 'The edits were saved as a draft, but the script does not validate, so the live widget is unchanged. Fix the error with more edits to the draft.';

/**
 * Applies string-replace edits to the working script (`draftCode ?? code`). A script that
 * validates goes live; one that does not is kept as the draft so the model can keep fixing it
 * without the home screen ever running a broken script.
 */
const tool = {
    id: WIDGET_TOOL_IDS.edit,
    get name() { return i18n.t('widgets.tools.edit.name'); },
    get description() { return i18n.t('widgets.tools.edit.description'); },
    defaultEnabled: false,
    category: 'default' as const,
    supportsOnDevice: false,
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function' as const,
        function: {
            name: WIDGET_TOOL_IDS.edit,
            description:
                'Change the widget\'s script with exact string replacements. Each old_string must match the current script exactly ' +
                '(whitespace included, no line numbers) and occur once, unless replace_all is true. Edits apply in order, all or nothing. ' +
                'The result is validated: if valid it goes live on the home screen; if not, it is kept as a draft and the error is ' +
                `returned so you can fix it with more edits. Use ${WIDGET_TOOL_IDS.view} first to see the exact text.`,
            parameters: {
                type: 'object' as const,
                properties: {
                    edits: {
                        type: 'array',
                        description: 'Replacements, applied in order.',
                        items: {
                            type: 'object',
                            properties: {
                                old_string: { type: 'string', description: 'Exact existing text to replace. Include enough surrounding lines to be unique.' },
                                new_string: { type: 'string', description: 'Replacement text. Must differ from old_string.' },
                                replace_all: { type: 'boolean', description: 'Replace every occurrence instead of exactly one. Defaults to false.' },
                            },
                            required: ['old_string', 'new_string'],
                        },
                    },
                },
                required: ['edits'] as const,
            },
        },
    },
    config: {},
    execute: async (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> => {
        try {
            const blocked = await widgetsBlockedMessage();
            if (blocked) return toolResult({ ok: false, saved: false, error: blocked });
            const found = await sessionWidget(context);
            if (typeof found === 'string') return found;
            const { widget } = found;

            const parsed = parseToolArgs<Args>(args, {});
            const applied = applyCodeEdits(widget.draftCode ?? widget.code, parsed.edits);
            if (!applied.ok) return toolResult({ ok: false, saved: false, error: applied.error });

            streamEmitter('report_status', i18n.t('widgets.tools.edit.status_checking', { name: widget.name }));
            const validation = await WidgetsNative.validate({ code: applied.code, widgetId: widget.id });
            if (validation.ok) {
                await WidgetsNative.update(widget.id, { code: applied.code, draftCode: null });
                DraftErrors.clear(widget.id);
                streamEmitter('report_status', i18n.t('widgets.tools.edit.status_live', { name: widget.name }));
                return toolResult({ ok: true, live: true, warnings: validation.warnings ?? [] });
            }

            await WidgetsNative.update(widget.id, { draftCode: applied.code });
            DraftErrors.set(widget.id, validation);
            return toolResult({ ok: false, saved_as_draft: true, ...validationFailure(validation), note: DRAFT_NOTE });
        } catch (error) {
            console.error('[edit_widget_code] failed', error);
            return toolResult({ ok: false, saved: false, error: `The edit could not be saved: ${errorMessage(error)}` });
        }
    },
};

export default tool;
