import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Modal, Pressable, Text, TouchableOpacity, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Video from 'react-native-video';
import { ArrowRight, Pause, Play, X } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import { type HighlightCard, type HighlightMedia, type HighlightsDeck } from '@/utils/highlights';
import usePalette, { useAppColorScheme } from '@/hooks/usePalette';
import useWideLayout from '@/hooks/useWideLayout';

/** In the wide layout the pager is a centered card of at most this size, not a full-window sheet. */
const WIDE_CARD_MAX_WIDTH = 560;
const WIDE_CARD_MAX_HEIGHT = 760;
/** Least space kept between the wide card and the window edges */
const WIDE_CARD_MARGIN = 24;

const COLORS = {
  dark: {
    page: '#0E0F0F',
    card: '#1B1B1E',
    muted: '#9F9FA0',
    /** Fill of the primary button, behind dark text */
    accent: '#B2DDFF',
    /** Accent as text and the current page dot */
    accentText: '#B2DDFF',
    dotIdle: 'rgba(255,255,255,0.25)',
  },
  light: {
    page: '#FFFFFF',
    card: '#EDF2FA',
    muted: '#6F6F71',
    accent: '#B2DDFF',
    accentText: '#0284C7',
    dotIdle: 'rgba(0,0,0,0.2)',
  },
};

function useHighlightColors() {
  return COLORS[useAppColorScheme()];
}

/**
 * Swipeable pager of highlight cards. Each card has a media slot (video or image, both remote)
 * over a title and body, with an optional call to action. Only the visible card's video plays.
 *
 * Presented as a full-screen modal so it works from anywhere: over the first chat after
 * onboarding, over whatever screen is up when an update lands, and from Settings.
 * In the wide layout (tablet landscape, desktop windows) it is a centered card over a dimmed window instead.
 */
export default function HighlightsCarousel({
  visible,
  deck,
  onClose,
  onCta,
}: {
  visible: boolean;
  deck: HighlightsDeck | null;
  /** Called when the user finishes or skips - stamp the version as seen here */
  onClose: () => void;
  /** Navigate to a card's deep link. The carousel closes first. */
  onCta?: (cta: NonNullable<HighlightCard['cta']>) => void;
}) {
  const { t } = useTranslation();
  const { isWide, windowWidth, windowHeight } = useWideLayout();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const colors = useHighlightColors();
  const listRef = useRef<FlatList<HighlightCard>>(null);
  const [index, setIndex] = useState(0);
  const cards = deck?.cards ?? [];
  const last = index >= cards.length - 1;
  // One page is as wide as the pager: the window, or the card in the wide layout.
  const width = isWide ? Math.min(WIDE_CARD_MAX_WIDTH, windowWidth - WIDE_CARD_MARGIN * 2) : windowWidth;
  const cardHeight = Math.min(WIDE_CARD_MAX_HEIGHT, windowHeight - insets.top - insets.bottom - WIDE_CARD_MARGIN * 2);
  const mediaMaxHeight = isWide ? cardHeight * 0.45 : windowHeight * 0.52;

  useEffect(() => { if (visible) setIndex(0); }, [visible]);
  // Rotating or resizing the window changes the page width - keep the current page in view.
  useEffect(() => { listRef.current?.scrollToOffset({ offset: index * width, animated: false }); }, [width]);

  const onScrollEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / width);
    if (next !== index) setIndex(Math.max(0, Math.min(cards.length - 1, next)));
  }, [width, index, cards.length]);

  const goNext = () => {
    if (last) return onClose();
    listRef.current?.scrollToIndex({ index: index + 1, animated: true });
    setIndex(index + 1);
  };

  if (!deck || !cards.length) return null;

  return (
    <Modal visible={visible} transparent={isWide} animationType={isWide ? 'fade' : 'slide'} onRequestClose={onClose} statusBarTranslucent>
      <View style={isWide ? { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.6)' } : { flex: 1 }}>
        <View style={isWide
          ? { width, height: cardHeight, backgroundColor: colors.page, borderRadius: 16, overflow: 'hidden', paddingTop: 16, paddingBottom: 20 }
          : { flex: 1, backgroundColor: colors.page, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16 }}>
          {/* Header */}
          <View className="flex flex-row items-center justify-between" style={{ paddingHorizontal: 20, marginBottom: 8 }}>
            <Text className="text-white light:text-[#0E0F0F] text-lg font-semibold">{t(deck.title)}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel={t('common.close')}>
              <X size={22} color={palette.icon} />
            </TouchableOpacity>
          </View>

          <FlatList
            ref={listRef}
            data={cards}
            horizontal
            pagingEnabled
            bounces={false}
            showsHorizontalScrollIndicator={false}
            keyExtractor={(card) => card.id}
            onMomentumScrollEnd={onScrollEnd}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            renderItem={({ item, index: i }) => (
              <View style={{ width }}>
                <HighlightPage card={item} active={visible && i === index} width={width} mediaMaxHeight={mediaMaxHeight} onCta={(cta) => { onClose(); onCta?.(cta); }} />
              </View>
            )}
          />

          {/* Footer: dots + primary button */}
          <View style={{ paddingHorizontal: 20, gap: 18 }}>
            <View className="flex flex-row items-center justify-center" style={{ gap: 6 }}>
              {cards.map((card, i) => (
                <View key={card.id} style={{ width: i === index ? 18 : 6, height: 6, borderRadius: 3, backgroundColor: i === index ? colors.accentText : colors.dotIdle }} />
              ))}
            </View>
            <TouchableOpacity
              onPress={goNext}
              activeOpacity={0.8}
              className="flex flex-row items-center justify-center rounded-lg"
              style={{ backgroundColor: colors.accent, paddingVertical: 14, gap: 8 }}>
              <Text style={{ color: '#0E0F0F' }} className="text-lg font-semibold">{last ? t('common.done') : t('common.next')}</Text>
              {!last && <ArrowRight size={18} color="#0E0F0F" weight="bold" />}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** One card of the pager. `width` is the page width, `mediaMaxHeight` the tallest its media may be. */
function HighlightPage({ card, active, width, mediaMaxHeight, onCta }: { card: HighlightCard; active: boolean; width: number; mediaMaxHeight: number; onCta: (cta: NonNullable<HighlightCard['cta']>) => void }) {
  const { t } = useTranslation();
  const colors = useHighlightColors();
  return (
    <View style={{ flex: 1, paddingHorizontal: 20, paddingTop: 8, gap: 18 }}>
      {card.media && (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <HighlightMediaView media={card.media} active={active} maxWidth={width - 40} maxHeight={mediaMaxHeight} />
        </View>
      )}
      <View style={{ gap: 8, flexGrow: card.media ? 0 : 1, justifyContent: card.media ? 'flex-start' : 'center' }}>
        <Text className="text-white light:text-[#0E0F0F] text-2xl font-bold">{t(card.title)}</Text>
        <Text style={{ color: colors.muted, lineHeight: 22 }} className="text-base">{t(card.body)}</Text>
        {card.cta && (
          <TouchableOpacity onPress={() => onCta(card.cta!)} activeOpacity={0.7} style={{ marginTop: 6, alignSelf: 'flex-start' }} className="flex flex-row items-center" >
            <Text style={{ color: colors.accentText }} className="text-base font-medium">{t(card.cta.label)}</Text>
            <ArrowRight size={16} color={colors.accentText} style={{ marginLeft: 4 }} />
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

/**
 * The media slot. Sized from `aspectRatio` before anything loads so the page does not jump.
 * Video autoplays muted and loops while its page is visible; tap toggles pause. On error the
 * poster (video) or a neutral placeholder (image) is shown instead - never a broken frame.
 */
export function HighlightMediaView({ media, active, maxWidth, maxHeight }: { media: HighlightMedia; active: boolean; maxWidth: number; maxHeight: number }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [paused, setPaused] = useState(false);
  const colors = useHighlightColors();

  // Fit the media's aspect ratio inside the slot
  let w = maxWidth;
  let h = w / media.aspectRatio;
  if (h > maxHeight) { h = maxHeight; w = h * media.aspectRatio; }
  const frame = { width: w, height: h, borderRadius: 16, overflow: 'hidden' as const, backgroundColor: colors.card };

  useEffect(() => { if (active) setPaused(false); }, [active]);

  if (media.type === 'image' || failed) {
    const uri = media.type === 'image' ? media.src : media.poster;
    return (
      <View style={frame}>
        {uri ? (
          <Image source={{ uri }} resizeMode="cover" style={{ width: '100%', height: '100%' }} onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />
        ) : null}
        {!loaded && <Spinner />}
      </View>
    );
  }

  return (
    <Pressable onPress={() => setPaused((p) => !p)} style={frame} accessibilityLabel={paused ? t('highlights.play_video') : t('highlights.pause_video')}>
      <Video
        source={{ uri: media.src }}
        poster={media.poster ? { source: { uri: media.poster }, resizeMode: 'cover' } : undefined}
        style={{ width: '100%', height: '100%' }}
        resizeMode="cover"
        repeat
        muted
        paused={!active || paused}
        controls={false}
        playInBackground={false}
        ignoreSilentSwitch="ignore"
        onLoad={() => setLoaded(true)}
        onError={(error) => { console.log('[Highlights] video failed', media.src, error); setFailed(true); }}
      />
      {!loaded && <Spinner />}
      {loaded && paused && (
        <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.25)' }}>
          <Play size={44} color="#FFF" weight="fill" />
        </View>
      )}
      {loaded && !paused && active && (
        <View style={{ position: 'absolute', right: 10, bottom: 10, opacity: 0.7 }}>
          <Pause size={18} color="#FFF" weight="fill" />
        </View>
      )}
    </Pressable>
  );
}

function Spinner() {
  const colors = useHighlightColors();
  return (
    <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator size="small" color={colors.muted} />
    </View>
  );
}
