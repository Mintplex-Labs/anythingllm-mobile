import { ActiveChatTurns, type ActiveChatTurn, type ChatTurnEvent } from '@/utils/chat/activeTurns';

function makeTurn(overrides: Partial<ActiveChatTurn> = {}): ActiveChatTurn {
    return {
        uuid: 'turn-1',
        workspaceSlug: 'ws',
        threadSlug: 'thread-a',
        chat: { uuid: 'turn-1', prompt: 'hi', response: { textResponse: '' } } as any,
        provider: {},
        awaitingApproval: false,
        abort: jest.fn(),
        ...overrides,
    };
}

describe('ActiveChatTurns', () => {
    it('streams a reply to watchers and hands over the final chat when it ends', () => {
        const turns = new ActiveChatTurns();
        const events: ChatTurnEvent[] = [];
        turns.watch((event) => events.push(event));

        turns.begin(makeTurn());
        expect(turns.all()).toHaveLength(1);

        const partial = { uuid: 'turn-1', response: { textResponse: 'Hel' } } as any;
        turns.update('thread-a', 'turn-1', partial);
        expect(turns.get('thread-a')?.chat).toBe(partial);

        const final = { uuid: 'turn-1', response: { textResponse: 'Hello' } } as any;
        turns.end('thread-a', 'turn-1', final);

        expect(events.map((event) => event.type)).toEqual(['update', 'update', 'end']);
        expect(events[2]).toMatchObject({ type: 'end', chat: final });
        expect(turns.all()).toHaveLength(0);
        expect(turns.get('thread-a')).toBeNull();
    });

    it('ignores updates and ends from a turn that is no longer the active one', () => {
        const turns = new ActiveChatTurns();
        turns.begin(makeTurn({ uuid: 'turn-2', chat: { uuid: 'turn-2' } as any }));

        turns.update('thread-a', 'turn-1', { uuid: 'turn-1' } as any);
        turns.end('thread-a', 'turn-1', null);

        expect(turns.get('thread-a')?.uuid).toBe('turn-2');
        expect(turns.get('thread-a')?.chat.uuid).toBe('turn-2');
    });

    it('only republishes the turn list when a turn begins or ends, not per token', () => {
        const turns = new ActiveChatTurns();
        const onChange = jest.fn();
        turns.subscribe(onChange);

        turns.begin(makeTurn());
        const listAfterBegin = turns.getSnapshot();
        turns.update('thread-a', 'turn-1', { uuid: 'turn-1' } as any);
        turns.update('thread-a', 'turn-1', { uuid: 'turn-1' } as any);

        expect(onChange).toHaveBeenCalledTimes(1);
        expect(turns.getSnapshot()).toBe(listAfterBegin);

        turns.end('thread-a', 'turn-1', null);
        expect(onChange).toHaveBeenCalledTimes(2);
        expect(turns.getSnapshot()).toEqual([]);
    });

    it('counts a thread as viewed while any screen has it open', () => {
        const turns = new ActiveChatTurns();
        const releaseFirst = turns.view('thread-a');
        const releaseSecond = turns.view('thread-a');

        releaseFirst();
        releaseFirst(); // releasing twice must not drop the other screen's view
        expect(turns.isViewed('thread-a')).toBe(true);

        releaseSecond();
        expect(turns.isViewed('thread-a')).toBe(false);
    });

    it('aborts only the turns matching the predicate', () => {
        const turns = new ActiveChatTurns();
        const onDevice = {};
        const a = makeTurn({ threadSlug: 'thread-a', provider: onDevice });
        const b = makeTurn({ uuid: 'turn-b', threadSlug: 'thread-b', provider: {} });
        turns.begin(a);
        turns.begin(b);

        turns.abortWhere((turn) => turn.provider === onDevice);

        expect(a.abort).toHaveBeenCalledTimes(1);
        expect(b.abort).not.toHaveBeenCalled();
    });
});
