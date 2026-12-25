import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FULL_FRAME, type FrameComposition } from '@usee/domain';

import {
  drawFrame,
  motionBlurPx,
  outputCanvasSize,
  paintCanvas,
  paintShadow,
  tracePicture,
} from './compositor';

type Call = readonly [string, ...unknown[]];

/** A 2D context that records what is drawn: each method call, and each property set as `name=`. */
function recordingContext(width: number, height: number, canvas: object = { width, height }) {
  const calls: Call[] = [];
  const target: Record<string | symbol, unknown> = { canvas };
  const context = new Proxy(target, {
    get: (object, key) =>
      key in object
        ? object[key]
        : (...args: unknown[]) => {
            calls.push([String(key), ...args]);
            if (key === 'createLinearGradient' || key === 'createRadialGradient') {
              return { addColorStop: () => {} };
            }
            if (key === 'measureText') {
              return { width: String(args[0]).length * 20 };
            }
            return undefined;
          },
    set: (_object, key, value) => {
      calls.push([`${String(key)}=`, value]);
      return true;
    },
  });
  return { context: context as unknown as CanvasRenderingContext2D, calls };
}

/** An OffscreenCanvas whose context records what is drawn on it, kept in the order they are made. */
class RecordingCanvas {
  static made: RecordingCanvas[] = [];
  readonly recording: ReturnType<typeof recordingContext>;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.recording = recordingContext(width, height, this);
    RecordingCanvas.made.push(this);
  }
  getContext() {
    return this.recording.context;
  }
}

/** A decoded picture of a size, as the compositor sees one. */
class Bitmap {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
}

const source = {} as CanvasImageSource;
const SOURCE = { width: 1280, height: 720 };
const still: FrameComposition = {
  camera: FULL_FRAME,
  blurs: [],
  annotations: [],
  cursor: undefined,
  clicks: [],
  clickEffect: 'ripple',
  cursorHeight: 0.05,
  cursorColor: '#ffffff',
  highlight: undefined,
  spotlight: 0,
  cameraMotion: 0,
};

const named = (calls: readonly Call[], name: string) => calls.filter((call) => call[0] === name);

/** Each call's numbers, to within floating-point error. */
function expectCall(calls: readonly Call[], expected: readonly (readonly number[])[]): void {
  expect(calls).toHaveLength(expected.length);
  for (const [index, numbers] of expected.entries()) {
    for (const [at, value] of numbers.entries()) {
      expect(calls[index]?.[at + 1]).toBeCloseTo(value, 6);
    }
  }
}

const SOLID = {
  aspect: 'source',
  background: { kind: 'solid', color: '#112233' },
  padding: 0,
  cornerRadius: 0,
  shadow: { opacity: 0, blur: 0.04, offsetY: 0.01 },
} as const;

beforeEach(() => {
  vi.stubGlobal(
    'Path2D',
    class {
      constructor(readonly d: string) {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('drawFrame', () => {
  it('draws the whole source over the canvas without a zoom', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, still);
    expect(named(calls, 'drawImage')).toEqual([
      ['drawImage', source, 0, 0, 1280, 720, 0, 0, 640, 360],
    ]);
  });

  it('crops to the camera’s view', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, {
      ...still,
      camera: { scale: 2, centerX: 0.75, centerY: 0.5 },
    });
    expect(named(calls, 'drawImage')).toEqual([
      ['drawImage', source, 640, 180, 640, 360, 0, 0, 640, 360],
    ]);
  });

  it('blurs a region where it lands, with a radius that zooms', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, {
      ...still,
      camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
      blurs: [
        {
          intensity: 0.01,
          regions: [{ kind: 'rectangle', bounds: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 } }],
        },
      ],
    });
    // 1 % of the frame height, at twice the frame's 360 pixels.
    expect(calls).toContainEqual(['filter=', 'blur(7.2px)']);
    // The region, traced in source units under the camera.
    expect(named(calls, 'rect')).toEqual([['rect', 0.4, 0.4, 0.2, 0.2]]);
    expect(calls).toContainEqual(['setTransform', 1280, 0, 0, 720, -320, -180]);
    // The patch reaches three radii past the region: 0.016875 of the frame's width, 0.03 of its height.
    const patch = named(calls, 'drawImage')[1] ?? [];
    expect(patch.slice(2).map((value) => Number(value).toFixed(2))).toEqual([
      '490.40',
      '266.40',
      '299.20',
      '187.20',
      '170.40',
      '86.40',
      '299.20',
      '187.20',
    ]);
  });

  // The clip's edge covers part of its pixels: what lies beneath the blur would show there as a line.
  it('lays nothing dark under a blur, whose patch covers the region by itself', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, {
      ...still,
      blurs: [
        {
          intensity: 0.01,
          regions: [{ kind: 'rectangle', bounds: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 } }],
        },
      ],
    });
    expect(named(calls, 'fillRect')).toEqual([]);
    expect(named(calls, 'drawImage')).toHaveLength(2); // the frame, then the patch
  });

  it('keeps a blur at the frame’s edge covered with the patch itself, drawn past the edge', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, {
      ...still,
      blurs: [
        {
          intensity: 0.05,
          regions: [{ kind: 'rectangle', bounds: { x: 0, y: 0.8, width: 0.5, height: 0.2 } }],
        },
      ],
    });
    expect(named(calls, 'fillRect')).toEqual([]);
    // Three radii of 18 pixels: the patch ends at the frame's left and bottom, and fades there.
    const [, beneath, patch] = named(calls, 'drawImage').map((call) => call.slice(2));
    const cut = [0, 468, 748, 252];
    expectCall([['', ...(patch ?? [])]], [[...cut, 0, 234, 374, 126]]);
    expectCall([['', ...(beneath ?? [])]], [[...cut, -54, 234, 428, 180]]);
  });

  it('writes a text annotation where it was put, sized with the zoom, on its label', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, {
      ...still,
      camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
      annotations: [
        {
          shape: {
            kind: 'text',
            text: 'Save',
            at: { x: 0.5, y: 0.375 },
            size: 0.05,
            color: '#ffffff',
            background: true,
          },
          opacity: 1,
        },
      ],
    });
    // At 2x on a 360 px canvas the frame is 720 px high: the text is 36 px, a quarter of the way down.
    expect(calls).toContainEqual(['font=', expect.stringMatching(/^600 36px /)]);
    expect(named(calls, 'fillText')).toEqual([['fillText', 'Save', 320, 90]]);
    // A dark label behind white words: the 80 px measured, padded on each side.
    expectCall(named(calls, 'roundRect'), [
      [320 - 40 - 14.4, 90 - 18 - 7.92, 80 + 28.8, 36 + 15.84, 10.8],
    ]);
    expect(calls).toContainEqual(['fillStyle=', 'rgba(20, 20, 20, 0.82)']);
  });

  it('draws an arrow to its point and a box round its bounds, faded as they fade', () => {
    const { context, calls } = recordingContext(1280, 720);
    drawFrame(context, source, SOURCE, {
      ...still,
      annotations: [
        {
          shape: {
            kind: 'arrow',
            from: { x: 0.25, y: 0.25 },
            to: { x: 0.5, y: 0.25 },
            lineWidth: 0.01,
            color: '#ff3b30',
          },
          opacity: 1,
        },
        {
          shape: {
            kind: 'box',
            bounds: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 },
            lineWidth: 0.01,
            color: '#34c759',
          },
          opacity: 0.5,
        },
      ],
    });
    // The shaft stops short of the point; the head, a filled triangle, ends on it.
    expect(named(calls, 'moveTo')[0]).toEqual(['moveTo', 320, 180]);
    expect(calls).toContainEqual(['moveTo', 640, 180]);
    expectCall(named(calls, 'roundRect'), [[320, 360, 640, 180, 10.8]]);
    expect(named(calls, 'globalAlpha=')).toEqual([
      ['globalAlpha=', 1],
      ['globalAlpha=', 0.5],
    ]);
    expect(calls).toContainEqual(['strokeStyle=', '#34c759']);
  });

  it('draws annotations under the cursor, which stays on top', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, {
      ...still,
      cursor: { x: 0.5, y: 0.5, shape: 'arrow' },
      annotations: [
        {
          shape: {
            kind: 'text',
            text: 'Here',
            at: { x: 0.5, y: 0.5 },
            size: 0.05,
            color: '#111111',
            background: false,
          },
          opacity: 1,
        },
      ],
    });
    const order = calls.map((call) => call[0]);
    expect(order.indexOf('fillText')).toBeLessThan(order.lastIndexOf('fill'));
  });

  it('puts the cursor’s hotspot on the pointer, scaled with the zoom', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, {
      ...still,
      camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
      cursor: { x: 0.5, y: 0.5, shape: 'arrow' },
    });
    // The centre of the view is the centre of the canvas; the box is 5 % of 720 pixels.
    expect(named(calls, 'translate')).toEqual([
      ['translate', 320, 180],
      ['translate', -3, -2],
    ]);
    expect(named(calls, 'scale')).toEqual([['scale', 1.5, 1.5]]);
    expect(named(calls, 'fill')).toHaveLength(1);
  });

  it('grows and fades each click ripple', () => {
    const ripple = (progress: number) => {
      const { context, calls } = recordingContext(640, 360);
      drawFrame(context, source, SOURCE, { ...still, clicks: [{ x: 0.5, y: 0.5, progress }] });
      const arc = named(calls, 'arc')[0] ?? [];
      return { radius: Number(arc[3]), fill: calls.find((call) => call[0] === 'fillStyle=')?.[1] };
    };
    const start = ripple(0);
    const end = ripple(0.9);
    expect(start.radius).toBeCloseTo(0.05 * 360 * 0.9 * 0.3, 6);
    expect(end.radius).toBeGreaterThan(start.radius);
    expect(start.fill).toBe('rgba(0, 0, 0, 0.22)');
  });

  it('draws each kind of click effect its own way', () => {
    const draw = (clickEffect: FrameComposition['clickEffect'], progress: number) => {
      const { context, calls } = recordingContext(640, 360);
      drawFrame(context, source, SOURCE, {
        ...still,
        camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
        cursor: { x: 0.5, y: 0.5, shape: 'arrow' },
        clicks: [{ x: 0.5, y: 0.5, progress }],
        clickEffect,
      });
      const arc = named(calls, 'arc')[0];
      return {
        radius: arc === undefined ? undefined : Number(arc[3]),
        fills: named(calls, 'fillStyle=').map((call) => String(call[1])),
        scale: named(calls, 'scale')[0]?.[1],
      };
    };
    // A pulse: a yellow dot that grows and fades.
    const pulse = [draw('pulse', 0.1), draw('pulse', 0.8)];
    expect(pulse[0]?.fills[0]).toMatch(/^rgba\(255, 200, 40, /);
    expect(pulse[1]?.radius).toBeGreaterThan(pulse[0]?.radius ?? Infinity);
    // A ring: it closes in on the point.
    expect(draw('ring', 0.8).radius).toBeLessThan(draw('ring', 0.1).radius ?? 0);
    // A bounce: no mark, the cursor pressed in at first and its own size again at the end.
    expect(draw('bounce', 0.2).radius).toBeUndefined();
    expect(draw('bounce', 0.2).scale).toBeCloseTo(1.5 * 0.78, 6);
    expect(draw('bounce', 1).scale).toBeCloseTo(1.5, 2);
    // None: nothing at all, the cursor as it is.
    expect(draw('none', 0.2)).toMatchObject({ radius: undefined, scale: 1.5 });
  });
});

describe('the styled canvas', () => {
  it('sizes the output canvas to the chosen aspect', () => {
    expect(outputCanvasSize(SOLID, SOURCE)).toEqual({ width: 1280, height: 720 });
    expect(outputCanvasSize({ ...SOLID, aspect: '1:1' }, SOURCE)).toEqual({
      width: 720,
      height: 720,
    });
    expect(outputCanvasSize({ ...SOLID, aspect: '9:16' }, SOURCE)).toEqual({
      width: 405,
      height: 720,
    });
  });

  it('fills a solid background and places the picture over the whole canvas', () => {
    const { context, calls } = recordingContext(1280, 720);
    const rect = paintCanvas(context, SOLID, SOURCE);
    expect(calls).toContainEqual(['fillStyle=', '#112233']);
    expect(named(calls, 'fillRect')).toContainEqual(['fillRect', 0, 0, 1280, 720]);
    expect(rect).toMatchObject({ x: 0, y: 0, w: 1280, h: 720, radius: 0 });
  });

  it.each([
    // An output of whole pixels misses the recording's own shape by a part of one.
    ['a small laptop', 'source', { width: 1366, height: 768 }, { width: 1920, height: 1080 }],
    ['a window', 'source', { width: 802, height: 600 }, { width: 1444, height: 1080 }],
    // The wider the window, the more a rounded height leaves at its sides.
    ['a wide window', 'source', { width: 1906, height: 400 }, { width: 1920, height: 402 }],
    ['a small preview', 'source', SOURCE, { width: 804, height: 452 }],
    // The recording's shape misses the chosen one by less than a pixel.
    ['a chosen shape', '16:9', { width: 1366, height: 768 }, { width: 1920, height: 1080 }],
  ] as const)(
    'leaves no line of background beside the picture of %s',
    (_name, aspect, sourceSize, { width, height }) => {
      const { context } = recordingContext(width, height);
      const rect = paintCanvas(context, { ...SOLID, aspect }, sourceSize);
      expect(rect).toEqual({ x: 0, y: 0, w: width, h: height, radius: 0 });
    },
  );

  it('keeps the bands beside a picture of another shape than the chosen one', () => {
    const { context } = recordingContext(1920, 1080);
    const rect = paintCanvas(context, { ...SOLID, aspect: '16:9' }, { width: 1920, height: 1076 });
    expect(rect.x).toBe(0);
    expect(rect.y).toBeCloseTo(2, 6);
    expect(rect.w).toBe(1920);
    expect(rect.h).toBeCloseTo(1076, 6);
  });

  it('shows a recording of another shape than the first one whole, in the middle', () => {
    const { context, calls } = recordingContext(1280, 720);
    // The canvas is as the first recording made it; this one is a window of 960 × 600.
    const rect = paintCanvas(context, SOLID, { width: 960, height: 600 });
    expect(rect.w).toBeCloseTo(1152, 6);
    expect(rect.h).toBeCloseTo(720, 6);
    expect(rect.x).toBeCloseTo(64, 6);
    expect(rect.y).toBeCloseTo(0, 6);
    expect(named(calls, 'fillRect')).toContainEqual(['fillRect', 0, 0, 1280, 720]);
  });

  it('insets the picture by the padding and rounds its corners', () => {
    const { context } = recordingContext(1280, 720);
    const rect = paintCanvas(context, { ...SOLID, padding: 0.1, cornerRadius: 0.25 }, SOURCE);
    // On a source-shaped output the picture is height-limited; the inset in y is the padding.
    expect(rect.y).toBeCloseTo(0.1 * 720, 3);
    expect(rect.h).toBeCloseTo(0.8 * 720, 3);
    expect(rect.radius).toBeGreaterThan(0);
  });

  it('paints a gradient background from a linear gradient', () => {
    const { context, calls } = recordingContext(1280, 720);
    paintCanvas(
      context,
      { ...SOLID, background: { kind: 'gradient', from: '#000000', to: '#ffffff', angle: 90 } },
      SOURCE,
    );
    expect(named(calls, 'createLinearGradient')).toHaveLength(1);
  });

  it('covers and blurs the source behind a blurred recording backdrop', () => {
    class BackgroundBitmap {
      readonly width = 1280;
      readonly height = 720;
    }
    vi.stubGlobal('ImageBitmap', BackgroundBitmap);
    const background = new BackgroundBitmap() as unknown as CanvasImageSource;
    const { context, calls } = recordingContext(1280, 720);
    paintCanvas(
      context,
      { ...SOLID, background: { kind: 'blurred-source', blur: 0.04 } },
      SOURCE,
      background,
    );
    expect(calls).toContainEqual(['filter=', 'blur(28.8px)']);
    const draws = named(calls, 'drawImage');
    expect(draws).toHaveLength(1);
    expect(draws[0]?.[1]).toBe(background);
    // Enlarged by 1 + 6 x blur about the centre, so the blur's soft edge falls outside.
    for (const [index, expected] of [-153.6, -86.4, 1587.2, 892.8].entries()) {
      expect(draws[0]?.[index + 2]).toBeCloseTo(expected, 6);
    }
  });

  it('covers the canvas with a decoded video frame, whose size is its display size', () => {
    // What preview and export hand over: a VideoFrame has no videoWidth or videoHeight.
    class DecodedFrame {
      readonly displayWidth = 1920;
      readonly displayHeight = 1080;
    }
    vi.stubGlobal('VideoFrame', DecodedFrame);
    const frame = new DecodedFrame() as unknown as CanvasImageSource;
    const { context, calls } = recordingContext(1280, 720);
    paintCanvas(
      context,
      { ...SOLID, background: { kind: 'blurred-source', blur: 0.05 } },
      SOURCE,
      frame,
    );
    const draw = named(calls, 'drawImage')[0];
    expect(draw?.[1]).toBe(frame);
    for (const [index, expected] of [-192, -108, 1664, 936].entries()) {
      expect(draw?.[index + 2]).toBeCloseTo(expected, 6);
    }
  });

  it('keeps the recording out of an image background, which waits for its own picture', () => {
    class DecodedFrame {
      readonly displayWidth = 1920;
      readonly displayHeight = 1080;
    }
    vi.stubGlobal('VideoFrame', DecodedFrame);
    const { context, calls } = recordingContext(1280, 720);
    paintCanvas(
      context,
      { ...SOLID, background: { kind: 'image', assetId: 'backdrop' } },
      SOURCE,
      new DecodedFrame() as unknown as CanvasImageSource,
    );
    expect(named(calls, 'drawImage')).toEqual([]);
  });

  describe('with an image behind the picture', () => {
    const behind = (blur?: number) =>
      ({
        ...SOLID,
        background: {
          kind: 'image',
          assetId: 'backdrop',
          ...(blur === undefined ? {} : { blur }),
        },
      }) as const;
    const photo = () => new Bitmap(1000, 1000) as unknown as ImageBitmap;

    beforeEach(() => {
      vi.stubGlobal('ImageBitmap', Bitmap);
      vi.stubGlobal('OffscreenCanvas', RecordingCanvas);
      RecordingCanvas.made = [];
    });

    it('covers the canvas once and copies that behind every frame', () => {
      const image = photo();
      const { context, calls } = recordingContext(1280, 720);
      paintCanvas(context, behind(), SOURCE, undefined, image);
      const [covered] = RecordingCanvas.made;
      // As wide as the canvas and centred, its overflow above and below cropped.
      expect(named(covered?.recording.calls ?? [], 'drawImage')).toEqual([
        ['drawImage', image, 0, -280, 1280, 1280],
      ]);
      expect(named(covered?.recording.calls ?? [], 'filter=')).toEqual([]);
      expect(named(calls, 'drawImage')).toEqual([['drawImage', covered, 0, 0]]);

      paintCanvas(context, behind(), SOURCE, undefined, image);
      expect(RecordingCanvas.made).toHaveLength(1);
      expect(named(calls, 'drawImage')).toHaveLength(2);
    });

    it('draws it again for another size, another blur or another picture', () => {
      const image = photo();
      paintCanvas(recordingContext(1280, 720).context, behind(), SOURCE, undefined, image);
      paintCanvas(recordingContext(640, 360).context, behind(), SOURCE, undefined, image);
      expect(RecordingCanvas.made).toHaveLength(2);
      paintCanvas(recordingContext(640, 360).context, behind(0.1), SOURCE, undefined, image);
      expect(RecordingCanvas.made).toHaveLength(4); // the covered picture, then its blur
      paintCanvas(recordingContext(640, 360).context, behind(0.1), SOURCE, undefined, photo());
      expect(RecordingCanvas.made).toHaveLength(6);
    });

    it('blurs it over itself enlarged, so no edge fades and the picture keeps its scale', () => {
      const { context, calls } = recordingContext(1280, 720);
      paintCanvas(context, behind(0.05), SOURCE, undefined, photo());
      const [covered, blurred] = RecordingCanvas.made;
      const drawn = blurred?.recording.calls ?? [];
      expect(named(drawn, 'filter=')).toEqual([['filter=', 'blur(36px)']]);
      const layers = named(drawn, 'drawImage');
      expect(layers.map((layer) => layer[1])).toEqual([covered, covered]);
      // First 1 + 6 × blur about the centre, past the blur's reach, then in its own place.
      expectCall(
        layers.map((layer) => ['drawImage', ...layer.slice(2)]),
        [
          [-192, -108, 1664, 936],
          [0, 0, 1280, 720],
        ],
      );
      expect(named(calls, 'drawImage')).toEqual([['drawImage', blurred, 0, 0]]);
    });
  });

  it('shadows the picture only when the style has a shadow, under the shape traced', () => {
    const { context, calls } = recordingContext(1280, 720);
    const rect = paintCanvas(context, SOLID, SOURCE);
    paintShadow(context, SOLID, () => tracePicture(context, rect));
    expect(named(calls, 'fill')).toHaveLength(0);
    const shadowed = { ...SOLID, shadow: { opacity: 0.5, blur: 0.04, offsetY: 0.01 } };
    paintShadow(context, shadowed, () => tracePicture(context, rect));
    expect(calls).toContainEqual(['shadowColor=', 'rgba(0, 0, 0, 0.5)']);
    expect(named(calls, 'roundRect')).toHaveLength(1);
    expect(named(calls, 'fill')).toHaveLength(1);
  });

  it('draws the picture into a given rect, offset and scaled to it', () => {
    const { context, calls } = recordingContext(1280, 720);
    drawFrame(context, source, SOURCE, still, { x: 100, y: 50, w: 400, h: 225 });
    expect(named(calls, 'drawImage')).toEqual([
      ['drawImage', source, 0, 0, 1280, 720, 100, 50, 400, 225],
    ]);
  });
});

describe('cursor colour, spotlight and motion blur', () => {
  const pointed = {
    ...still,
    camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
    cursor: { x: 0.5, y: 0.5, shape: 'arrow' as const },
  };

  it('fills the cursor in its colour with an outline that stands out from it', () => {
    const light = recordingContext(640, 360);
    drawFrame(light.context, source, SOURCE, { ...pointed, cursorColor: '#ffe14d' });
    expect(light.calls).toContainEqual(['fillStyle=', '#ffe14d']);
    expect(light.calls).toContainEqual(['strokeStyle=', '#111']);
    const dark = recordingContext(640, 360);
    drawFrame(dark.context, source, SOURCE, { ...pointed, cursorColor: '#1a1a40' });
    expect(dark.calls).toContainEqual(['strokeStyle=', '#fff']);
  });

  it('dims the picture away from the cursor only with a spotlight', () => {
    const off = recordingContext(640, 360);
    drawFrame(off.context, source, SOURCE, pointed);
    expect(named(off.calls, 'createRadialGradient')).toHaveLength(0);
    const on = recordingContext(640, 360);
    drawFrame(on.context, source, SOURCE, { ...pointed, spotlight: 0.6 });
    expect(named(on.calls, 'createRadialGradient')).toHaveLength(1);
  });

  describe('the highlight', () => {
    // The camera at 2x on a canvas 360 high: the cursor's box is 0.05 * 720 = 36 px.
    const BOX = 36;
    const circle = { shape: 'circle', color: '#ffe14d', size: 1 } as const;
    const line = { ...circle, shape: 'line' } as const;
    const at = { x: 0.6, y: 0.4, shape: 'arrow' } as const;
    // (0.6 - 0.5) * 2 * 640 + 320 and (0.4 - 0.5) * 2 * 360 + 180.
    const [X, Y] = [448, 108];
    const drawn = (frame: Partial<FrameComposition>) => {
      const { context, calls } = recordingContext(640, 360);
      drawFrame(context, source, SOURCE, { ...pointed, cursor: at, ...frame });
      return calls;
    };

    it('is a disc around the cursor, as large as it is asked to be', () => {
      expectCall(named(drawn({ highlight: circle }), 'arc'), [[X, Y, 1.1 * BOX, 0, 2 * Math.PI]]);
      expectCall(named(drawn({ highlight: { ...circle, size: 2 } }), 'arc'), [
        [X, Y, 2.2 * BOX, 0, 2 * Math.PI],
      ]);
    });

    it('or a line across the whole picture at the cursor’s height, its ends out of sight', () => {
      const [rect] = named(drawn({ highlight: { ...line, size: 1.5 } }), 'rect');
      const [left = 0, top = 0, width = 0, height = 0] = (rect?.slice(1) ?? []) as number[];
      expect(top).toBeCloseTo(Y - (1.5 * BOX) / 2, 6);
      expect(height).toBeCloseTo(1.5 * BOX, 6);
      expect(left).toBeLessThan(-1);
      expect(left + width).toBeGreaterThan(641);
    });

    it('inks a light page as a marker does, and lights up a dark one', () => {
      const calls = drawn({ highlight: circle });
      expect(calls).toContainEqual(['fillStyle=', '#ffe14d']);
      const modes = named(calls, 'globalCompositeOperation=').map(([, mode]) => mode);
      expect(modes).toEqual(expect.arrayContaining(['multiply', 'screen']));
      // Its edge is drawn as it is, and so is all that comes after.
      expect(modes.at(-1)).toBe('source-over');
    });

    it('leaves the words of a light page dark enough to read along, and still lights a dark one', () => {
      const calls = drawn({ highlight: circle });
      const ink = [0xff, 0xe1, 0x4d].map((value) => value / 255);
      /** How bright what was `grey` comes out, for the eye: each fill as the canvas blends it. */
      const under = (grey: number) => {
        let color = [grey, grey, grey];
        let mode: unknown = 'source-over';
        let alpha = 1;
        for (const [name, value] of calls) {
          if (name === 'globalCompositeOperation=') mode = value;
          if (name === 'globalAlpha=') alpha = Number(value);
          if (name !== 'fill' || (mode !== 'multiply' && mode !== 'screen')) continue;
          color = color.map((c, i) => {
            const blended = mode === 'multiply' ? c * ink[i]! : 1 - (1 - c) * (1 - ink[i]!);
            return c + alpha * (blended - c);
          });
        }
        const [r, g, b] = color.map((c) => ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05;
      };
      const [dark, white] = [30 / 255, 1];
      expect(under(white) / under(dark)).toBeGreaterThan(10);
      expect(under(dark) / (((dark + 0.055) / 1.055) ** 2.4 + 0.05)).toBeGreaterThan(1.2);
    });

    it('lies on the picture, under annotations, clicks and the cursor', () => {
      const calls = drawn({
        highlight: line,
        annotations: [
          {
            opacity: 1,
            shape: {
              kind: 'box',
              bounds: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
              color: '#ff0000',
              lineWidth: 0.01,
            },
          },
        ],
        clicks: [{ x: 0.6, y: 0.4, progress: 0.5 }],
      });
      const order = ['drawImage', 'rect', 'roundRect', 'arc', 'rotate'].map((name) =>
        calls.findIndex((call) => call[0] === name),
      );
      expect(order).not.toContain(-1);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('is gone with the cursor', () => {
      const calls = drawn({ highlight: circle, cursor: undefined });
      expect(named(calls, 'arc')).toEqual([]);
    });

    it('leaves a line in the light and the rest of the page dim, for reading along', () => {
      const calls = drawn({ highlight: line, spotlight: 0.5 });
      expect(named(calls, 'createRadialGradient')).toEqual([]);
      expect(calls).toContainEqual(['fillStyle=', 'rgba(0, 0, 0, 0.325)']);
      expectCall(named(calls, 'fillRect'), [
        [0, 0, 640, Y - BOX / 2],
        [0, Y + BOX / 2, 640, 360 - (Y + BOX / 2)],
      ]);
    });

    it('never has the spotlight dim a disc', () => {
      const calls = drawn({ highlight: { ...circle, size: 3 }, spotlight: 0.5 });
      expectCall(named(calls, 'createRadialGradient'), [[X, Y, 3.3 * BOX, X, Y, 10.3 * BOX]]);
      expectCall(named(drawn({ spotlight: 0.5 }), 'createRadialGradient'), [
        [X, Y, 2 * BOX, X, Y, 9 * BOX],
      ]);
    });
  });

  it('blurs a moving camera more the faster it moves, and never a still one', () => {
    expect(motionBlurPx(1, 0, 1080)).toBe(0);
    expect(motionBlurPx(0, 3, 1080)).toBe(0);
    expect(motionBlurPx(1, 1, 1080)).toBeGreaterThan(0);
    expect(motionBlurPx(1, 4, 1080)).toBeCloseTo(0.012 * 1080, 0);
    const moving = recordingContext(640, 360);
    drawFrame(moving.context, source, SOURCE, { ...still, cameraMotion: 2 }, undefined, 1);
    expect(
      moving.calls.some((call) => call[0] === 'filter=' && String(call[1]).startsWith('blur(')),
    ).toBe(true);
  });
});

describe('picture quality', () => {
  it('scales the picture with high-quality smoothing, so zoomed text does not shimmer', () => {
    const { context, calls } = recordingContext(640, 360);
    drawFrame(context, source, SOURCE, {
      ...still,
      camera: { scale: 1.6, centerX: 0.4, centerY: 0.5 },
    });
    expect(calls).toContainEqual(['imageSmoothingEnabled=', true]);
    expect(calls).toContainEqual(['imageSmoothingQuality=', 'high']);
  });
});
