// Draws a captured picture as the encoder takes it: scaled by averaging, then
// split into the planes of BT.709 video-range NV12 (picture_converter.h, ADR-016).

Texture2D<float4> picture : register(t0);
SamplerState bilinear : register(s0);

// All in the picture's pixels, a pixel's middle at .5.
cbuffer Placement : register(b0) {
  float2 origin;  // the corner of the kept region
  float2 scale;   // how much of the picture one drawn pixel stands for
  float2 first;   // the middles of the region's corner pixels: no other is read
  float2 last;
  float2 end;     // where the picture ends
  float2 texel;   // 1 / the texture's size
  uint2 taps;     // reads across and down that cover `scale`
};

static const float3 kLuma = float3(0.2126, 0.7152, 0.0722);

// One triangle that covers the whole target.
float4 cover(uint id : SV_VertexID) : SV_Position {
  return float4(id == 1 ? 3 : -1, id == 2 ? -3 : 1, 0, 1);
}

// The picture at `place`, blended between pixels; black where it does not reach.
float3 read(float2 place) {
  return all(place < end)
             ? picture.SampleLevel(bilinear, clamp(place, first, last) * texel, 0).rgb
             : float3(0, 0, 0);
}

// The part `t` of a square's side that starts at `from`: two neighbouring
// pixels read at once, between them by how much of each the square covers.
// Gives where to read and what that weighs.
float2 tap(float from, float side, uint t) {
  const float pixel = floor(from + 0.01) + 2 * t;  // 0.01: `from` may round to just under a whole pixel
  const float near = max(0, min(from + side, pixel + 1) - max(from, pixel));
  const float far = max(0, min(from + side, pixel + 2) - max(from, pixel + 1));
  const float weight = near + far;
  return float2(pixel + 0.5 + (weight > 0 ? far / weight : 0), weight);
}

// The mean of the square of the picture that a drawn pixel stands for.
float4 average(float4 position : SV_Position) : SV_Target {
  const float2 from = origin + (position.xy - 0.5) * scale;
  float4 sum = 0;
  [loop] for (uint y = 0; y < taps.y; ++y) {
    const float2 down = tap(from.y, scale.y, y);
    [loop] for (uint x = 0; x < taps.x; ++x) {
      const float2 across = tap(from.x, scale.x, x);
      const float weight = across.y * down.y;
      sum += weight * float4(read(float2(across.x, down.x)), 1);
    }
  }
  return float4(sum.rgb / sum.a, 1);
}

float luma_at(float2 position) {
  const float2 place = origin + position;
  const float3 colour = all(place < end) ? picture.Load(int3(place, 0)).rgb : float3(0, 0, 0);
  return (16 + 219 * dot(colour, kLuma)) / 255;
}

float luma(float4 position : SV_Position) : SV_Target {
  return luma_at(position.xy);
}

// The same for a part of the plane, written instead of drawn (ADR-020).
cbuffer Part : register(b1) {
  uint2 corner;
  uint2 beyond;  // where the part ends
};
RWTexture2D<unorm float> brightness : register(u0);

[numthreads(8, 8, 1)]
void write_luma(uint3 id : SV_DispatchThreadID) {
  const uint2 at = corner + id.xy;
  if (all(at < beyond)) {
    brightness[at] = luma_at(at + 0.5);
  }
}

// Each sample from the 4 x 4 pixels around its middle, weighed 1 3 3 1 both
// ways: the coloured edges that ClearType gives letters cancel out instead of
// tinting them. A read three quarters of a pixel from the middle weighs its two
// pixels 1 to 3.
float2 chroma(float4 position : SV_Position) : SV_Target {
  const float2 middle = origin + 2 * position.xy;
  const float3 colour = (read(middle + float2(-0.75, -0.75)) + read(middle + float2(0.75, -0.75)) +
                         read(middle + float2(-0.75, 0.75)) + read(middle + float2(0.75, 0.75))) / 4;
  const float y = dot(colour, kLuma);
  return (128 + 224 * float2((colour.b - y) / 1.8556, (colour.r - y) / 1.5748)) / 255;
}
