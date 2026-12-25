/** The part of the workspace of the picture editor that the circle covers. */
export const CIRCLE_SHARE = 0.76;
const FILL_SHARE = 0.9;

/**
 * Where a picture is drawn, as the six numbers of canvas `setTransform`, for a picture whose centre is at 0, 0.
 * `offset` is in pixels of the workspace, which is `view` wide. The canvas is `size` wide and shows the middle
 * `visible` pixels of that workspace, so the editor, the preview and the saved file always agree.
 */
export function imageMatrix(image, { zoom, rotation, offset }, { view, size, visible }) {
  const ratio = size / visible;
  const scale = Math.min(view / image.width, view / image.height) * FILL_SHARE * zoom * ratio;
  const quarter = ((Math.round(rotation / 90) % 4) + 4) % 4;
  const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][quarter];
  return [scale * cos, scale * sin, -scale * sin, scale * cos, size / 2 + offset.x * ratio, size / 2 + offset.y * ratio];
}

export function drawImage(ctx, image, position, target) {
  ctx.save();
  ctx.setTransform(...imageMatrix(image, position, target));
  ctx.drawImage(image, -image.width / 2, -image.height / 2);
  ctx.restore();
}
