import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import uiStore from '@/store/UIStore';
import { usePageColumn } from '@/components/SafeView';
import { showToast } from '@/utils/Notification';
import { Button, Card, DevHeader, Section, useDevColors } from '../../components';

type StoredLLMPreference = {
  provider: string;
  config: { model: string; [key: string]: any };
};

const DEFAULT_PREFERENCE: StoredLLMPreference = {
  provider: 'openai',
  config: { model: 'gpt-4' },
};

export default function LLMManagerView({ onExit }: { onExit: () => void }) {
  const insets = useSafeAreaInsets();
  const colors = useDevColors();
  const column = usePageColumn();
  const inputStyle = {
    backgroundColor: colors.input,
    padding: 16,
    textAlignVertical: 'center' as const,
  };
  const [stored, setStored] = useState<StoredLLMPreference | null>(null);
  const [draft, setDraft] = useState<StoredLLMPreference | null>(null);

  useEffect(() => {
    uiStore.getFromStorage('llmPreference', DEFAULT_PREFERENCE).then(value => {
      setStored(value);
      setDraft(value);
    });
  }, []);

  const dirty =
    !!draft &&
    !!stored &&
    (draft.provider !== stored.provider || draft.config.model !== stored.config.model);

  async function save() {
    if (!draft) return;
    const next = {
      ...draft,
      provider: draft.provider.trim(),
      config: { ...draft.config, model: draft.config.model.trim() },
    };
    await uiStore.setToStorage('llmPreference', next);
    setStored(next);
    setDraft(next);
    showToast('LLM preference saved');
  }

  return (
    <>
      <DevHeader title="LLM Preference" onBack={onExit} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={[{
            paddingHorizontal: 8,
            paddingBottom: insets.bottom + 20,
            gap: 24,
            flexGrow: 1,
          }, column]}>
          <Section
            title="Override"
            description="Writes directly to the stored preference. Other config keys (API key, base URL, etc.) are kept as-is. Use Settings for the normal flow.">
            <View className="flex flex-col" style={{ gap: 12 }}>
              <View className="flex flex-col" style={{ gap: 8 }}>
                <Text style={{ color: colors.muted }} className="text-sm uppercase">
                  Provider
                </Text>
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={inputStyle}
                  className="rounded-lg text-white light:text-[#0E0F0F] placeholder:text-white/50 light:placeholder:text-[#9CA3AF]"
                  placeholder="e.g. openai"
                  value={draft?.provider ?? ''}
                  onChangeText={text =>
                    setDraft(prev => (prev ? { ...prev, provider: text } : prev))
                  }
                />
              </View>
              <View className="flex flex-col" style={{ gap: 8 }}>
                <Text style={{ color: colors.muted }} className="text-sm uppercase">
                  Model
                </Text>
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={inputStyle}
                  className="rounded-lg text-white light:text-[#0E0F0F] placeholder:text-white/50 light:placeholder:text-[#9CA3AF]"
                  placeholder="e.g. gpt-4"
                  value={draft?.config?.model ?? ''}
                  onChangeText={text =>
                    setDraft(prev =>
                      prev ? { ...prev, config: { ...prev.config, model: text } } : prev,
                    )
                  }
                />
              </View>
              <Button label="Save preference" disabled={!dirty} onPress={save} />
            </View>
          </Section>

          <Section title="Stored value">
            <Card>
              <Text selectable className="text-white light:text-[#0E0F0F] text-sm font-mono">
                {stored ? JSON.stringify(stored, null, 2) : 'Loading...'}
              </Text>
            </Card>
          </Section>
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}
