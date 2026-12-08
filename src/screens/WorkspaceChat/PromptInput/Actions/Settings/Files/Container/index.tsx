import { View, Text, FlatList, TouchableOpacity } from "react-native";
import Document, { DocumentType } from "@/database/models/Document";
import Loading from "./loading";
import Error from "./error";
import Empty from "./empty";
import { Circle, File } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { tKey } from "@/i18n";
import usePalette, { useIsLightMode } from "@/hooks/usePalette";

interface FilesListContainerProps {
    selectedFileUuids: string[];
    setSelectedFileUuids: React.Dispatch<React.SetStateAction<string[]>>;
    files: DocumentType[];
    /** Thread of the open chat - decides which full-context documents are labelled as active */
    currentThreadSlug?: string | null;
    error: Error | null;
    isLoading: boolean;
    optionsActive: boolean;
    disabled: boolean;
}

export default function FilesListContainer({ selectedFileUuids, setSelectedFileUuids, files, currentThreadSlug = null, error, isLoading, disabled }: FilesListContainerProps) {
    if (isLoading) return <Loading />;
    if (error) return <Error error={error} />;
    if (files.length === 0) return <Empty />;

    // Documents that reach the model from this thread first, then everything else, newest first within each group.
    const sorted = [...files].sort((a, b) => {
        const aActive = !Document.isFullContext(a) || Document.appliesToThread(a, currentThreadSlug);
        const bActive = !Document.isFullContext(b) || Document.appliesToThread(b, currentThreadSlug);
        if (aActive !== bActive) return aActive ? -1 : 1;
        return (b.createdAt ?? 0) - (a.createdAt ?? 0);
    });

    return (
        <FlatList
            data={sorted}
            renderItem={({ item }) => {
                const isSelected = selectedFileUuids.includes(item.uuid);
                return (
                    <FileItem
                        file={item}
                        currentThreadSlug={currentThreadSlug}
                        selected={isSelected}
                        disabled={disabled}
                        onSelect={() => {
                            if (isSelected) setSelectedFileUuids((prev) => prev.filter((uuid) => uuid !== item.uuid));
                            else setSelectedFileUuids((prev) => [...prev, item.uuid]);
                        }}
                    />
                )
            }}
            keyExtractor={(item) => item.uuid}
            className="flex-1"
            ItemSeparatorComponent={() => <View style={{ height: 1 }} className="bg-[#27282A] light:bg-[#D3D4D4]" />}
            ListEmptyComponent={<Empty />}
            scrollEnabled={true}
            showsVerticalScrollIndicator={true}
        />
    );
}

interface FileItemProps {
    file: DocumentType;
    currentThreadSlug: string | null;
    selected: boolean;
    onSelect: () => void;
    disabled: boolean;
}

/**
 * "Embedded" documents are searched from every thread; full-context ones only apply to the thread they were attached in.
 * `label` is a translation key.
 */
function describeDocument(file: DocumentType, currentThreadSlug: string | null): { label: string; active: boolean } {
    if (!Document.isFullContext(file)) return { label: tKey('chat.files.embedded'), active: true };
    if (!file.threadSlug) return { label: tKey('chat.files.full_every_thread'), active: true };
    if (file.threadSlug === currentThreadSlug) return { label: tKey('chat.files.full_this_thread'), active: true };
    return { label: tKey('chat.files.full_another_thread'), active: false };
}

function FileItem({ file, currentThreadSlug, selected, onSelect, disabled }: FileItemProps) {
    const { t } = useTranslation();
    const { label, active } = describeDocument(file, currentThreadSlug);
    const palette = usePalette();
    const isLight = useIsLightMode();
    const inactiveIconColor = isLight ? palette.iconSecondary : '#888';
    return (
        <TouchableOpacity
            onPress={onSelect}
            style={{ paddingVertical: 16, }}
            className="flex flex-row items-center justify-between disabled:opacity-50"
            disabled={disabled}
        >
            <View style={{ gap: 8 }} className='flex flex-row items-center justify-start'>
                <View className='relative'>
                    <Circle size={24} color={selected ? palette.icon : inactiveIconColor} />
                    {selected && <Circle size={16} color={isLight ? palette.accent : '#36bffa'} weight='fill' style={{ position: 'absolute', top: (24 - 16) / 2, left: (24 - 16) / 2 }} />}
                </View>
                <File size={20} color={active ? palette.icon : inactiveIconColor} />
                <View className='flex flex-col shrink'>
                    <Text className="text-lg text-[--primary-text]" numberOfLines={1} style={{ opacity: active ? 1 : 0.6 }}>{file.name}</Text>
                    <Text className="text-xs" style={{ color: palette.textSecondary }}>{t(label)}</Text>
                </View>
            </View>
        </TouchableOpacity>
    );
}