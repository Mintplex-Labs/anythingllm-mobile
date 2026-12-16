import Svg, { Circle, Rect } from 'react-native-svg';

/**
 * The mark for home screen widgets: a widget tile sitting above a row of app icons, the way one
 * looks on a launcher. Drawn here because no icon in the app's set reads as "widget".
 *
 * @param color - the widget tile and, fainter, the app icons
 * @param cutout - the colour of the surface behind the glyph, used for the details on the tile
 */
export default function WidgetGlyph({ size = 24, color, cutout }: { size?: number; color: string; cutout: string }) {
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
            <Rect x={2} y={2.5} width={20} height={11.5} rx={3.2} fill={color} />
            <Rect x={5} y={5.6} width={5.5} height={1.7} rx={0.85} fill={cutout} opacity={0.75} />
            <Rect x={5} y={8.9} width={8.5} height={2.2} rx={1.1} fill={cutout} />
            <Circle cx={17.4} cy={8.25} r={2.35} fill="none" stroke={cutout} strokeWidth={1.5} />
            {[2, 7.4, 12.8, 18.2].map((x) => (
                <Rect key={x} x={x} y={17} width={3.8} height={3.8} rx={1.15} fill={color} opacity={0.45} />
            ))}
        </Svg>
    );
}
