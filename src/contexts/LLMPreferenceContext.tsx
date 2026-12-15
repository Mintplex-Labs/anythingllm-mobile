import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import uiStore from '@/store/UIStore';
import getLLM, { LLMProvider } from '@/utils/AiProviders';
import { OnDeviceProviderConstructorProps } from '@/utils/AiProviders/onDevice';
import { findProviderDefinition, providerDisplayName } from '@/utils/llmproviders';
import ToolsManager from '@/utils/ToolsManager';
import ActiveChatTurns from '@/utils/chat/activeTurns';
import ActiveCompactions from '@/utils/chat/compaction/registry';

interface LLMPreferenceContextType {
    llmPreferences: { provider: string; config: any };
    LLMProvider: LLMProvider | null;
    isLoading: boolean;
    error: Error | null;
    fetchLLMPreference: () => Promise<void>;
    updateLLMPreference: (provider: string, config: any) => Promise<void>;
    providerToName: (provider: string) => string;
}

const LLMPreferenceContext = createContext<LLMPreferenceContextType | null>(null);

function providerToName(provider: string) {
    return providerDisplayName(provider);
}

export function LLMPreferenceProvider({ children }: { children: ReactNode }) {
    const [llmPreferences, setLlmPreferences] = useState<{ provider: string; config: any }>({
        provider: 'unknown',
        config: {},
    });
    const [LLMProvider, setLLMProvider] = useState<LLMProvider | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);

    async function fetchLLMPreference() {
        try {
            setIsLoading(true);
            setError(null);
            const preferences = await uiStore.getFromStorage('llmPreference', { provider: 'unknown', config: {} });
            if (!preferences.provider || preferences.provider === 'unknown') return setLlmPreferences(preferences); // if provider is unknown, don't fetch the LLM provider
            setLlmPreferences(preferences);
            setLLMProvider(getLLM(preferences.provider, preferences.config));
        } catch (error) {
            console.error('Error getting LLM preferences:', error);
            setError(error as Error);
        } finally {
            setIsLoading(false);
        }
    }

    async function updateLLMPreference(provider: string, config: any) {
        try {
            const newPreferences = { provider, config };
            await uiStore.setToStorage('llmPreference', newPreferences);
            setLlmPreferences(newPreferences);
            setLLMProvider(getLLM(provider, config));
            // Some tools are only offered to cloud providers - rebuild the cached tool list
            ToolsManager.resetTools();
        } catch (error) {
            console.error('Error updating LLM preferences:', error);
            setError(error as Error);
        }
    }

    // Listen for changes to the LLM preference so we can update the LLM provider across the app
    useEffect(() => {
        const handleLLMPreferenceChange = (event: { details: { provider: string, config: Record<string, any> } }) => {
            setLlmPreferences(event.details);
            ToolsManager.resetTools();
            let llmProvider: LLMProvider | null = null;
            switch (event.details.provider) {
                case 'native': {
                    const onDeviceConfig = event.details.config as OnDeviceProviderConstructorProps['config'];
                    llmProvider = getLLM(event.details.provider, onDeviceConfig);
                    // Replies keep running after their chat screen closes, so one may still be generating on
                    // the shared on-device model. Swapping the model would cut it off and save the partial
                    // reply as if it were complete - stop it the way the stop button does instead.
                    const onDevice = llmProvider;
                    if (onDevice.model !== (onDeviceConfig?.model ?? null)) {
                        ActiveChatTurns.abortWhere((turn) => turn.provider === onDevice);
                        // A chat summary being written on it is stopped too (nothing is saved).
                        ActiveCompactions.all().filter((compaction) => compaction.provider === onDevice).forEach((compaction) => compaction.abort());
                    }
                    llmProvider.loadNewModel(onDeviceConfig!.model as string);
                    break;
                }
                default: {
                    // Every external provider (OpenAI, OpenRouter, Anthropic, Ollama, ...) is built the same way
                    // from its saved `{ apiKey, baseUrl, model, region }` config.
                    if (!findProviderDefinition(event.details.provider)) break;
                    llmProvider = getLLM(event.details.provider, event.details.config);
                    if (event.details.config?.model) llmProvider.loadNewModel(event.details.config.model);
                    break;
                }
            }
            setLLMProvider(llmProvider);
        };

        uiStore.emitter.addListener('llmPreference', handleLLMPreferenceChange);
        return () => uiStore.emitter.removeAllListeners('llmPreference');
    }, []);

    // Initial fetch
    useEffect(() => {
        fetchLLMPreference();
    }, []);

    return (
        <LLMPreferenceContext.Provider
            value={{
                llmPreferences,
                LLMProvider,
                isLoading,
                error,
                fetchLLMPreference,
                updateLLMPreference,
                providerToName,
            }}
        >
            {children}
        </LLMPreferenceContext.Provider>
    );
}

export function useLLMPreference() {
    const context = useContext(LLMPreferenceContext);
    if (!context) throw new Error('useLLMPreference must be used within a LLMPreferenceProvider');
    return context;
} 