import { ActivityIndicator, KeyboardAvoidingView, Platform, Text, TextInput, TouchableOpacity, View, useWindowDimensions } from "react-native";
import SafeView from "@/components/SafeView";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, CheckCircle } from "phosphor-react-native";
import { WorkspaceType } from "@/database/models/Workspace";
import { IWorkspacePageKey } from "../index";
import { useState, useEffect, useRef, useCallback } from "react";
import useKeyboardHeight from "@/hooks/useKeyboardHeight";
import { PAGE_MAX_WIDTH } from "@/hooks/useWideLayout";
import debounce from 'lodash/debounce';
import Workspace from '@/database/models/Workspace';
import { showToast } from "@/utils/Notification";
import useHighjackBackButtonPress from "@/hooks/useHighjackBackButtonPress";
import useLLMProvider from "@/hooks/useLLMPreference";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import usePalette, { useIsLightMode } from "@/hooks/usePalette";

interface NumericInputViewProps {
    workspace: WorkspaceType;
    goToPage: (page: IWorkspacePageKey) => void;
    field: keyof WorkspaceType;
    /**
     * Value applied when the user taps "Reset". `null` means the field is optional:
     * reset clears the input and the workspace stores `null` (eg: temperature -> provider default).
     */
    resetValue: number | null;
    /** Translation keys - resolved with t() when rendered */
    title: string;
    currentLabel: string;
    suggestionsLabel?: string;
    saveErrorMessage: string;
    hint?: string;
    placeholder: string;
    reattachProviderOnSave?: boolean;
    suggestions?: (string | number)[];
    /**
     * Stored when the input is cleared, and shown as an empty input. Lets a field tell "cleared"
     * apart from "reset" (eg: max tool calls -> 0 = no limit, while reset stores `null` = default).
     */
    emptyValue?: number;
    /** Shown in the input while the stored value is `null`, eg: the default the provider will use */
    nullDisplayValue?: number;
    /** Translation key for extra hint text - resolved with t() and these params */
    hintParams?: Record<string, string | number>;
}

const DEFAULT_SAVE_STATUS = {
    text: '',
    state: 'waiting' as 'waiting' | 'saving' | 'saved',
};

/** How a numeric (or null) workspace value is shown in the input. */
const toText = (value: number | null | undefined) => (typeof value === 'number' ? value.toString() : '');

export function NumericInputView({ workspace, goToPage, field, title, currentLabel, suggestionsLabel, saveErrorMessage, placeholder, resetValue, hint, hintParams, reattachProviderOnSave = false, suggestions = [], emptyValue, nullDisplayValue }: NumericInputViewProps) {
    const { t } = useTranslation();
    const palette = usePalette();
    const isLight = useIsLightMode();
    useHighjackBackButtonPress(() => { goToPage('main'); return true; });
    const insets = useSafeAreaInsets();
    const keyboardHeight = useKeyboardHeight();
    const { height: windowHeight } = useWindowDimensions();
    const { LLMProvider } = useLLMProvider();
    const allowEmpty = resetValue === null || emptyValue !== undefined;
    const valueToText = (value: number | null | undefined) => {
        if (emptyValue !== undefined && value === emptyValue) return '';
        if (value === null || value === undefined) return toText(nullDisplayValue);
        return toText(value);
    };
    const initialValue = (workspace[field] as number | null | undefined) ?? resetValue;
    // The raw text is kept separately from the parsed number so partial input like "0." is not rewritten while typing.
    const [text, setText] = useState(valueToText(initialValue));
    // The value the input maps to - differs from the text when it has a display stand-in (eg: null -> the default).
    const [pendingValue, setPendingValue] = useState<number | null>(initialValue);
    const [saveStatus, setSaveStatus] = useState(DEFAULT_SAVE_STATUS);

    const debouncedSave = useRef(
        debounce(async (newValue: number | null) => {
            if (
                newValue === workspace[field] ||
                !Workspace.writableFields[field].validate(newValue as any).valid
            ) {
                setSaveStatus(DEFAULT_SAVE_STATUS);
                return;
            }

            setSaveStatus({ text: i18n.t('workspace_settings.autosaving'), state: 'saving' });
            try {
                const updatedWorkspace = await Workspace.update([{ field: 'slug', value: workspace.slug }], { [field]: newValue });

                // Some updates require re-attaching the provider to the workspace
                // enabled via flag
                if (reattachProviderOnSave) {
                    if (!!updatedWorkspace && !!LLMProvider) {
                        LLMProvider.attachWorkspaceToProvider(updatedWorkspace as WorkspaceType);
                    }
                }

                setSaveStatus({ text: i18n.t('workspace_settings.autosaved'), state: 'saved' });
            } catch (err) {
                console.error(`Error saving ${field}:`, err);
                showToast(i18n.t(saveErrorMessage));
            } finally {
                setTimeout(() => setSaveStatus(DEFAULT_SAVE_STATUS), 2000);
            }
        }, 1000)
    ).current;

    const handleValueChange = useCallback((nextText: string) => {
        setText(nextText);

        if (nextText.trim() === '') {
            // Empty input only means something for optional fields - otherwise wait for a number.
            if (!allowEmpty) return;
            const value = emptyValue ?? null;
            setPendingValue(value);
            debouncedSave(value);
            return;
        }

        const value = parseFloat(nextText);
        if (isNaN(value)) return;
        setPendingValue(value);
        debouncedSave(value);
    }, [debouncedSave, allowEmpty, emptyValue]);

    const handleReset = useCallback(() => {
        setText(valueToText(resetValue));
        setPendingValue(resetValue);
        debouncedSave(resetValue);
    }, [debouncedSave, resetValue]);

    useEffect(() => {
        return () => debouncedSave.cancel();
    }, [debouncedSave]);

    const resetText = valueToText(resetValue);

    return (
        <SafeView scrollable={false} safeAreaClassNames="pt-[21px] bg-[#1B1B1E] light:bg-white" containerClassNames="flex-1 flex flex-col" maxContentWidth={PAGE_MAX_WIDTH}>
            {/* Header */}
            <View style={{ paddingHorizontal: 30, paddingTop: insets.top, paddingBottom: 20 }} className="w-full flex flex-row items-center justify-center relative">
                <TouchableOpacity onPress={() => goToPage('main')} style={{ top: insets.top + 2 }} className="absolute left-0 flex flex-row items-center gap-2">
                    <ArrowLeft size={24} color={palette.icon} weight="bold" />
                </TouchableOpacity>
                <Text style={{ maxWidth: '80%', color: palette.textSecondary }} numberOfLines={1} ellipsizeMode="middle" className="text-lg font-medium">{t(title)}</Text>
            </View>

            <KeyboardAvoidingView style={{ paddingHorizontal: 18, gap: 8 }} behavior={Platform.OS === "ios" ? "padding" : "height"} className="flex-1 flex flex-col">
                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    <View className="flex flex-row items-center justify-between">
                        <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{t(currentLabel)}</Text>
                        <View className="flex flex-row items-center">
                            <ActivityIndicator size="small" color={palette.icon} animating={saveStatus.state === 'saving'} style={{ transform: [{ scale: 0.5 }] }} />
                            {saveStatus.state === 'saved' && <CheckCircle size={12} color={palette.success} style={{ marginRight: 2 }} />}
                            <Text style={{ color: palette.textSecondary }} className="text-sm">{saveStatus.text}</Text>
                        </View>
                    </View>
                    <TextInput
                        keyboardType="numeric"
                        autoFocus={true}
                        style={{
                            maxHeight: windowHeight - keyboardHeight - insets.top - insets.bottom - 200,
                            backgroundColor: palette.surfaceRaised,
                            textAlignVertical: 'center',
                            padding: 16
                        }}
                        className="rounded-lg text-white light:text-[#0E0F0F] text-left"
                        placeholderTextColor={isLight ? palette.placeholder : 'rgba(255,255,255,0.5)'}
                        value={text}
                        onChangeText={handleValueChange}
                        placeholder={t(placeholder)}
                    />
                    {(text !== resetText || pendingValue !== resetValue) && (
                        <TouchableOpacity onPress={handleReset} className="flex flex-row items-center justify-center">
                            <Text className="text-white light:text-[#0E0F0F]">{t('common.reset')}</Text>
                        </TouchableOpacity>
                    )}
                </View>
                <View className="w-full flex flex-col" style={{ gap: 12 }}>
                    {hint && <Text style={{ color: palette.textSecondary }} className="text-sm">{t(hint, hintParams).replace(/\\n/g, '\n')}</Text>}
                </View>
                {suggestions?.length > 0 && !!suggestionsLabel && (
                    <View style={{ gap: 10, marginTop: 30 }} className="flex flex-col">
                        <Text style={{ color: palette.textSecondary }} className="text-sm uppercase">{t(suggestionsLabel)}</Text>
                        <View style={{ gap: 10, flexWrap: 'wrap', flexDirection: 'row', justifyContent: 'flex-start' }} className="flex flex-row items-center justify-center">
                            {suggestions
                                .filter((suggestion) => suggestion.toString() !== text)
                                .map((suggestion) => (
                                    <TouchableOpacity key={suggestion} style={{ paddingHorizontal: 10, paddingVertical: 5 }} onPress={() => handleValueChange(suggestion.toString())} className="flex flex-row items-center justify-center bg-white/10 light:bg-black/10 rounded-full">
                                        <Text className="text-white light:text-[#0E0F0F]">{suggestion}</Text>
                                    </TouchableOpacity>
                                ))}
                        </View>
                    </View>
                )}
            </KeyboardAvoidingView>
        </SafeView>
    );
}
