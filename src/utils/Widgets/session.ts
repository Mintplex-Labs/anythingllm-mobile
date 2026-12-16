/**
 * Which widget edit thread an LLM turn belongs to.
 *
 * The edit-thread runner creates one per turn and hands it to the tool loop as
 * `ToolExecutionContext.widgetSession`. Widget tools read it instead of taking a widget id from the
 * model, so a turn in one widget's thread cannot touch another widget. A main-chat turn has none,
 * which is how `build_widget` knows to start a fresh thread.
 */
export interface WidgetSessionState {
    threadSlug: string;
    /**
     * Null until the thread's first successful `build_widget` call creates the widget. The tool
     * writes the new id here so the runner can report it when the turn ends.
     */
    widgetId: string | null;
}
