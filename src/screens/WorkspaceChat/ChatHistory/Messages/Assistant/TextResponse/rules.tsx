import { StyleSheet, View, Text } from "react-native";
import { darkPalette, lightPalette, type ColorScheme, type Palette } from "@/utils/palette";
import { MathBlock, MathInline } from "./Math";

function createMarkdownRules(palette: Palette, isLight: boolean) {
    return {
        // Horizontal Rule
        hr: (node, _children, _parent, _styles) => (
            <View key={node.key} style={[{ backgroundColor: isLight ? '#D3D4D4' : 'rgba(178,221,255,0.2)', height: 1 }]} />
        ),

        // Tokens from mathPlugin. Invalid TeX shows its source in the inline code / code block style.
        math_inline: (node, _children, _parent, styles) => (
            <MathInline key={node.key} tex={node.content} markup={node.markup} display={!!node.sourceMeta?.display} color={palette.text} fallbackStyle={styles.code_inline} />
        ),
        math_block: (node, _children, _parent, styles) => (
            <MathBlock key={node.key} tex={node.content} color={palette.text} fallbackStyle={styles.code_inline} />
        ),

        fence: (node, _children, _parent, styles) => {
            // ```math is how GitHub writes display math.
            if (node?.sourceInfo?.trim() === 'math') {
                return <MathBlock key={node.key} tex={node.content} color={palette.text} fallbackStyle={styles.code_inline} />;
            }
            return (
                <View key={node.key} style={{ borderRadius: 10, overflow: 'hidden', borderColor: palette.borderSubtle, borderWidth: 1 }}>
                    <View style={{ backgroundColor: palette.surface, borderTopLeftRadius: 10, borderTopRightRadius: 10, padding: 5 }}>
                        <Text style={{ color: palette.text, alignSelf: 'flex-end', fontSize: 12, fontFamily: 'monospace', opacity: 0.5 }}>{node?.sourceInfo || 'text'}</Text>
                    </View>
                    <Text style={{ color: palette.text, padding: 5, paddingTop: 10, fontFamily: 'monospace', backgroundColor: isLight ? '#E2E7EE' : '#222628', borderBottomLeftRadius: 10, borderBottomRightRadius: 10 }}>{node.content}</Text>
                </View>
            )
        }
    }
}

/**
 * Styles for markdown elements that are overrides for styling
 * https://github.com/iamacup/react-native-markdown-display/blob/master/src/lib/styles.js
 */
function createMarkdownStyles(palette: Palette, isLight: boolean) {
    const TABLE_BORDER = isLight ? '#D3D4D4' : 'rgba(255,255,255,0.18)';
    const CODE_BACKGROUND = isLight ? '#E2E7EE' : 'rgba(178,221,255,0.2)';

    return StyleSheet.create({
        body: {
            color: palette.text,
        },
        // `mergeStyle` is off, so each key below replaces the library's light-theme default entirely.
        code_inline: {
            color: palette.text,
            backgroundColor: CODE_BACKGROUND,
            borderRadius: 4,
            paddingHorizontal: 4,
            fontFamily: 'monospace',
        },
        code_block: {
            color: palette.text,
            backgroundColor: CODE_BACKGROUND,
        },
        link: {
            color: palette.accent,
            textDecorationLine: 'underline',
        },
        // Blockquote: default is a light grey box (#F5F5F5) which swallows the white text.
        blockquote: {
            backgroundColor: isLight ? '#EDF2FA' : 'rgba(255,255,255,0.06)',
            borderColor: palette.accent,
            borderLeftWidth: 3,
            borderRadius: 6,
            paddingHorizontal: 12,
            paddingVertical: 6,
            marginVertical: 6,
        },
        // Tables: defaults draw black borders (#000) which vanish on the dark background.
        table: {
            borderWidth: 1,
            borderColor: TABLE_BORDER,
            borderRadius: 6,
            overflow: 'hidden',
            marginVertical: 8,
        },
        thead: {
            backgroundColor: isLight ? '#EDF2FA' : 'rgba(255,255,255,0.08)',
        },
        th: {
            flex: 1,
            padding: 8,
            borderRightWidth: 1,
            borderColor: TABLE_BORDER,
        },
        tr: {
            flexDirection: 'row',
            borderBottomWidth: 1,
            borderColor: TABLE_BORDER,
        },
        td: {
            flex: 1,
            padding: 8,
            borderRightWidth: 1,
            borderColor: TABLE_BORDER,
        },
    })
}

/** Built once per scheme so every message shares the same rules and styles objects. */
const MARKDOWN_THEMES = {
    dark: { rules: createMarkdownRules(darkPalette, false), styles: createMarkdownStyles(darkPalette, false) },
    light: { rules: createMarkdownRules(lightPalette, true), styles: createMarkdownStyles(lightPalette, true) },
};

export function markdownTheme(scheme: ColorScheme) {
    return MARKDOWN_THEMES[scheme];
}
