export interface CodeEdit {
    old_string: string;
    new_string: string;
    replace_all?: boolean;
}

export type ApplyCodeEditsResult =
    | { ok: true; code: string; replacements: number }
    | { ok: false; editIndex: number; error: string };

function collapseWhitespace(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function countOccurrences(haystack: string, needle: string): number {
    return haystack.split(needle).length - 1;
}

/**
 * String-replace edits in the style of a code editor tool. Edits apply in order, each to the
 * result of the ones before it, and all or nothing: the first edit that cannot apply returns an
 * error and the original code is left untouched. Errors are worded for the model that sent the
 * edits, so it can fix them and retry.
 */
export function applyCodeEdits(code: string, edits: unknown): ApplyCodeEditsResult {
    if (!Array.isArray(edits) || edits.length === 0) {
        return { ok: false, editIndex: -1, error: 'edits must be a non-empty array of { old_string, new_string, replace_all? } objects.' };
    }

    let working = code;
    let replacements = 0;
    for (const [index, raw] of edits.entries()) {
        const label = `edits[${index}]`;
        const afterEarlier = index > 0 ? ` Edits apply in order, so it must match the script as it is after ${index === 1 ? 'edits[0] was' : `edits[0..${index - 1}] were`} applied.` : '';
        const edit = (raw ?? {}) as Partial<CodeEdit>;
        if (typeof edit.old_string !== 'string' || typeof edit.new_string !== 'string') {
            return { ok: false, editIndex: index, error: `${label} needs both old_string and new_string as strings.` };
        }
        const { old_string: oldString, new_string: newString } = edit;
        if (oldString.length === 0) {
            return { ok: false, editIndex: index, error: `${label}.old_string is empty. Quote the exact existing text to replace; to add code, include a nearby existing line in old_string and repeat it in new_string.` };
        }
        if (oldString === newString) {
            return { ok: false, editIndex: index, error: `${label}.old_string and new_string are identical, so it would change nothing.` };
        }

        const count = countOccurrences(working, oldString);
        if (count === 0) {
            const normalisedMatch = collapseWhitespace(working).includes(collapseWhitespace(oldString));
            const hint = normalisedMatch
                ? ' Text matching it exists if whitespace is ignored: check indentation, spaces and line breaks.'
                : '';
            return {
                ok: false,
                editIndex: index,
                error: `${label}.old_string was not found in the script.${hint}${afterEarlier} Call view_widget_code to copy the exact current text. No edits were applied.`,
            };
        }
        if (count > 1 && !edit.replace_all) {
            return {
                ok: false,
                editIndex: index,
                error: `${label}.old_string matches ${count} places in the script. Add surrounding lines so it matches exactly one, or set replace_all: true to change every match. No edits were applied.`,
            };
        }

        if (edit.replace_all) {
            working = working.split(oldString).join(newString);
            replacements += count;
        } else {
            // Slicing instead of String.replace, which would treat `$&` and friends in new_string as patterns.
            const at = working.indexOf(oldString);
            working = working.slice(0, at) + newString + working.slice(at + oldString.length);
            replacements += 1;
        }
    }
    return { ok: true, code: working, replacements };
}
