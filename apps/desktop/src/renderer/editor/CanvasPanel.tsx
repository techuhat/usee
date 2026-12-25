import type { CanvasStyleDto, ProjectSnapshot } from '@usee/contracts';

import {
  BACKGROUNDS,
  darker,
  sameBackground,
  type Background,
  type BackgroundSwatch,
} from './backgrounds';
import { ColorField, CommitSlider } from './controls';
import { Section, Segmented, Swatches, Switch, type Choice } from './ui';

type Aspect = CanvasStyleDto['aspect'];

/** A rectangle of the output's shape, so each choice shows what it makes. */
function ShapeGlyph({ width, height }: { readonly width: number; readonly height: number }) {
  return (
    <svg className="shape-glyph" viewBox="0 0 24 24" aria-hidden="true">
      <rect x={12 - width / 2} y={12 - height / 2} width={width} height={height} rx="1.5" />
    </svg>
  );
}

const SHAPES: readonly Choice<Aspect>[] = [
  {
    value: 'source',
    label: 'Auto',
    title: 'As recorded',
    icon: <ShapeGlyph width={18} height={13} />,
  },
  { value: '16:9', label: '16:9', title: 'Landscape', icon: <ShapeGlyph width={20} height={11} /> },
  { value: '9:16', label: '9:16', title: 'Vertical', icon: <ShapeGlyph width={11} height={20} /> },
  { value: '1:1', label: '1:1', title: 'Square', icon: <ShapeGlyph width={16} height={16} /> },
  { value: '4:5', label: '4:5', title: 'Portrait', icon: <ShapeGlyph width={14} height={17.5} /> },
];

const percent = (value: number) => `${Math.round(value * 100)}%`;

/** A plain colour, and the second one it can run to. */
function PlainColours({
  background,
  onChange,
}: {
  readonly background: Extract<Background, { kind: 'solid' | 'gradient' }>;
  readonly onChange: (background: Background) => void;
}) {
  const color = background.kind === 'solid' ? background.color : background.from;
  return (
    <>
      <ColorField
        label="Colour"
        value={color}
        onCommit={(next) =>
          onChange(
            background.kind === 'solid'
              ? { kind: 'solid', color: next }
              : { ...background, from: next },
          )
        }
      />
      <Switch
        label="Second colour"
        checked={background.kind === 'gradient'}
        onChange={(on) =>
          onChange(
            on
              ? { kind: 'gradient', from: color, to: darker(color), angle: 180 }
              : { kind: 'solid', color },
          )
        }
      />
      {background.kind === 'gradient' && (
        <>
          <ColorField
            label="Runs to"
            value={background.to}
            onCommit={(to) => onChange({ ...background, to })}
          />
          <CommitSlider
            label="Angle"
            value={background.angle}
            min={0}
            max={360}
            step={15}
            format={(value) => `${Math.round(value)}°`}
            onCommit={(angle) => onChange({ ...background, angle })}
          />
        </>
      )}
    </>
  );
}

/** The output canvas: its shape, background, padding, corners, shadow and motion blur. */
export function CanvasPanel({
  style,
  oneShape,
  images,
  imageFailed,
  onChange,
  onChooseImage,
}: {
  readonly style: CanvasStyleDto;
  /** Every recording on the timeline has the same shape as the first one. */
  readonly oneShape: boolean;
  /** The pictures the project holds, to pick from beside the presets. */
  readonly images: ProjectSnapshot['images'];
  /** The image behind the recording could not be loaded. */
  readonly imageFailed: boolean;
  readonly onChange: (style: CanvasStyleDto) => void;
  /** Asks for a picture file, which then goes behind the recording. */
  readonly onChooseImage: () => void;
}) {
  const setBackground = (background: Background) => onChange({ ...style, background });
  const { background } = style;
  // One image takes another's place without changing the blur.
  const blur = background.kind === 'image' ? background.blur : undefined;
  const swatches: readonly BackgroundSwatch[] = [
    ...BACKGROUNDS,
    ...images.map(({ id, mediaUrl }, index) => ({
      id,
      name: `Image ${index + 1}`,
      paint: `url("${mediaUrl}") center / cover`,
      background: {
        kind: 'image' as const,
        assetId: id,
        ...(blur === undefined ? {} : { blur }),
      },
    })),
  ];
  const selected = swatches.find((swatch) => sameBackground(swatch.background, background));
  return (
    <div className="inspector-body" data-testid="canvas-panel">
      <Section title="Shape">
        <Segmented
          label="Shape"
          value={style.aspect}
          choices={SHAPES}
          onChange={(aspect) => onChange({ ...style, aspect })}
        />
      </Section>

      <Section
        title="Background"
        aside={<span className="section-note">{selected?.name ?? 'Custom'}</span>}
      >
        <Swatches
          label="Background"
          swatches={swatches}
          selected={selected?.id}
          onPick={(swatch) => {
            const picked = swatches.find((candidate) => candidate.id === swatch.id);
            if (picked !== undefined) {
              setBackground(picked.background);
            }
          }}
        />
        <button type="button" onClick={onChooseImage}>
          Choose image
        </button>
        {(background.kind === 'solid' || background.kind === 'gradient') && (
          <PlainColours background={background} onChange={setBackground} />
        )}
        {background.kind === 'blurred-source' && (
          <>
            <CommitSlider
              label="Backdrop blur"
              value={background.blur}
              min={0.01}
              max={0.15}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onCommit={(blur) => setBackground({ kind: 'blurred-source', blur })}
            />
            <p className="note">Uses the recorded picture behind the framed video.</p>
          </>
        )}
        {background.kind === 'image' && (
          <>
            <CommitSlider
              label="Backdrop blur"
              value={background.blur ?? 0}
              min={0}
              max={0.15}
              step={0.01}
              format={(value) => (value === 0 ? 'Off' : percent(value))}
              onCommit={(blur) => setBackground({ ...background, blur })}
            />
            {imageFailed && (
              <p className="note" role="alert">
                usee could not load this image. Choose another one.
              </p>
            )}
          </>
        )}
        {style.padding === 0 && style.aspect === 'source' && oneShape && (
          <p className="note">
            The recording covers the whole canvas. Add padding to see the background.
          </p>
        )}
      </Section>

      <Section title="Frame">
        <CommitSlider
          label="Padding"
          value={style.padding}
          min={0}
          max={0.4}
          step={0.01}
          format={percent}
          onCommit={(padding) => onChange({ ...style, padding })}
        />
        <CommitSlider
          label="Corners"
          value={style.cornerRadius}
          min={0}
          max={0.5}
          step={0.01}
          format={percent}
          onCommit={(cornerRadius) => onChange({ ...style, cornerRadius })}
        />
        <CommitSlider
          label="Shadow"
          value={style.shadow.opacity}
          min={0}
          max={1}
          step={0.05}
          format={percent}
          onCommit={(opacity) => onChange({ ...style, shadow: { ...style.shadow, opacity } })}
        />
      </Section>

      <Section title="Motion">
        <CommitSlider
          label="Motion blur"
          value={style.motionBlur ?? 0}
          min={0}
          max={1}
          step={0.05}
          format={(value) => (value === 0 ? 'Off' : percent(value))}
          onCommit={(motionBlur) => onChange({ ...style, motionBlur })}
        />
        <p className="note">Blurs the picture while the camera moves.</p>
      </Section>
    </div>
  );
}
