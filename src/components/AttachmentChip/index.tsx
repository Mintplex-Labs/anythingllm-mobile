import React from 'react';
import { ActivityIndicator, Image, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
    File, FileCode, FileCsv, FileDoc, FileHtml, FileMd, FilePdf, FilePpt, FileText, FileTxt, FileXls, X,
    type IconProps,
} from 'phosphor-react-native';
import { getExtension } from '@/utils/DocumentParser/registry';
import { formatBytes } from '@/utils/formatters';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';

export const ATTACHMENT_CHIP_HEIGHT = 48;
const BADGE_SIZE = 32;
const BADGE_RADIUS = 8;

type FileVisual = { Icon: React.ComponentType<IconProps>; tint: string; label: string };

/**
 * Icon, accent colour and short label per file type. Colours follow the conventions people already
 * associate with each format (Acrobat red, Word blue, Excel green, PowerPoint orange).
 */
const FILE_VISUALS: Record<string, FileVisual> = {
    pdf: { Icon: FilePdf, tint: '#F04438', label: 'PDF' },
    docx: { Icon: FileDoc, tint: '#2B7CD3', label: 'DOCX' },
    doc: { Icon: FileDoc, tint: '#2B7CD3', label: 'DOC' },
    xlsx: { Icon: FileXls, tint: '#21A366', label: 'XLSX' },
    xlsm: { Icon: FileXls, tint: '#21A366', label: 'XLSM' },
    xls: { Icon: FileXls, tint: '#21A366', label: 'XLS' },
    ods: { Icon: FileXls, tint: '#21A366', label: 'ODS' },
    pptx: { Icon: FilePpt, tint: '#D35230', label: 'PPTX' },
    ppt: { Icon: FilePpt, tint: '#D35230', label: 'PPT' },
    csv: { Icon: FileCsv, tint: '#0E9F8A', label: 'CSV' },
    tsv: { Icon: FileCsv, tint: '#0E9F8A', label: 'TSV' },
    md: { Icon: FileMd, tint: '#7880FF', label: 'MD' },
    markdown: { Icon: FileMd, tint: '#7880FF', label: 'MD' },
    html: { Icon: FileHtml, tint: '#E9701D', label: 'HTML' },
    htm: { Icon: FileHtml, tint: '#E9701D', label: 'HTML' },
    json: { Icon: FileCode, tint: '#C9A227', label: 'JSON' },
    xml: { Icon: FileCode, tint: '#C9A227', label: 'XML' },
    yaml: { Icon: FileCode, tint: '#C9A227', label: 'YAML' },
    yml: { Icon: FileCode, tint: '#C9A227', label: 'YAML' },
    txt: { Icon: FileTxt, tint: '#9AA0A6', label: 'TXT' },
    log: { Icon: FileText, tint: '#9AA0A6', label: 'LOG' },
    rtf: { Icon: FileText, tint: '#9AA0A6', label: 'RTF' },
};
const DEFAULT_VISUAL: FileVisual = { Icon: File, tint: '#9AA0A6', label: 'FILE' };
/** Tints too pale to read on a light chip; the brand colours read fine on both. */
const LIGHT_TINTS: Record<string, string> = {
    '#C9A227': '#B54708',
    '#9AA0A6': '#6F6F71',
};

export function getFileVisual(fileName: string): FileVisual {
    const ext = getExtension(fileName);
    if (FILE_VISUALS[ext]) return FILE_VISUALS[ext];
    return ext ? { ...DEFAULT_VISUAL, label: ext.toUpperCase().slice(0, 5) } : DEFAULT_VISUAL;
}

/** 20% alpha of a hex colour for the badge background. */
function tintBackground(hex: string) {
    return `${hex}33`;
}

export interface AttachmentChipProps {
    name: string;
    size?: number;
    processing?: boolean;
    /** Base64 data URL; when present the chip shows a thumbnail instead of a file badge. */
    imageUri?: string;
    onPress?: () => void;
    onRemove?: () => void;
}

/**
 * Compact card for a single attachment above the prompt input: a colour-coded file badge (or image
 * thumbnail), the file name truncated in the middle so the extension survives, a caption with type
 * and size, and a remove button. While processing, the badge becomes a spinner and the card dims.
 */
export default function AttachmentChip({ name, size = 0, processing = false, imageUri, onPress, onRemove }: AttachmentChipProps) {
    const { t } = useTranslation();
    const palette = usePalette();
    const isLight = useIsLightMode();
    const isImage = !!imageUri;
    const visual = getFileVisual(name);
    const tint = isLight ? (LIGHT_TINTS[visual.tint] ?? visual.tint) : visual.tint;
    const typeLabel = visual === DEFAULT_VISUAL ? t('attachments.file_type_generic') : visual.label;
    const caption = processing
        ? t('attachments.processing')
        : [isImage ? t('attachments.image') : typeLabel, size > 0 ? formatBytes(size, 1) : null].filter(Boolean).join(' · ');

    return (
        <TouchableOpacity
            onPress={onPress}
            disabled={processing || !onPress}
            activeOpacity={0.75}
            accessibilityLabel={processing ? t('attachments.name_processing', { name }) : name}
            className="flex flex-row items-center bg-[#26262A] border-[#38383D] light:bg-[#E2E7EE] light:border-[#D3D4D4]"
            style={{
                height: ATTACHMENT_CHIP_HEIGHT,
                maxWidth: 240,
                paddingLeft: 8,
                paddingRight: onRemove ? 4 : 12,
                borderRadius: 14,
                borderWidth: 1,
                opacity: processing ? 0.7 : 1,
                columnGap: 10,
            }}
        >
            {processing ? (
                <View style={{ width: BADGE_SIZE, height: BADGE_SIZE, borderRadius: BADGE_RADIUS }} className="items-center justify-center bg-[#38383D] light:bg-[#D3D9E2]">
                    <ActivityIndicator size="small" color={palette.icon} />
                </View>
            ) : isImage ? (
                <Image
                    source={{ uri: imageUri }}
                    style={{ width: BADGE_SIZE, height: BADGE_SIZE, borderRadius: BADGE_RADIUS, backgroundColor: isLight ? palette.surfaceActive : '#38383D' }}
                    resizeMode="cover"
                />
            ) : (
                <View
                    style={{ width: BADGE_SIZE, height: BADGE_SIZE, borderRadius: BADGE_RADIUS, backgroundColor: tintBackground(tint) }}
                    className="items-center justify-center"
                >
                    <visual.Icon size={20} color={tint} weight="fill" />
                </View>
            )}

            <View className="flex-shrink" style={{ minWidth: 0 }}>
                <Text numberOfLines={1} ellipsizeMode="middle" className="text-white light:text-[#0E0F0F] text-[13px] font-medium" style={{ lineHeight: 17 }}>
                    {name}
                </Text>
                <Text numberOfLines={1} className="text-[11px]" style={{ color: isLight ? palette.textSecondary : '#9AA0A6', lineHeight: 14 }}>
                    {caption}
                </Text>
            </View>

            {onRemove && (
                <TouchableOpacity
                    onPress={onRemove}
                    disabled={processing}
                    hitSlop={8}
                    accessibilityLabel={t('attachments.remove_named', { name })}
                    className="items-center justify-center"
                    style={{ width: 28, height: 28, borderRadius: 14 }}
                >
                    <X size={14} color={isLight ? palette.iconSecondary : '#C7C9CC'} weight="bold" />
                </TouchableOpacity>
            )}
        </TouchableOpacity>
    );
}
