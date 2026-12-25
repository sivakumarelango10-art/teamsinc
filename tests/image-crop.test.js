import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imageMatrix } from '../src/utils/imageCrop.js';

const VIEW = 320;
const CIRCLE = 243.2;
const at = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];

test('the saved picture shows exactly what is inside the circle', () => {
  const image = { width: 1200, height: 800 };
  for (const [size, position] of [[512, { zoom: 1, rotation: 0, offset: { x: 50, y: 0 } }], [96, { zoom: 2.5, rotation: 90, offset: { x: -30, y: 40 } }], [512, { zoom: 1.4, rotation: 270, offset: { x: 12, y: -70 } }]]) {
    const shown = imageMatrix(image, position, { view: VIEW, size: VIEW, visible: VIEW });
    const saved = imageMatrix(image, position, { view: VIEW, size, visible: CIRCLE });
    for (const point of [[0, 0], [200, -150], [-400, 90]]) {
      const inCircle = at(shown, ...point).map((value) => (value - VIEW / 2) / CIRCLE);
      const inPicture = at(saved, ...point).map((value) => (value - size / 2) / size);
      inCircle.forEach((value, axis) => assert.ok(Math.abs(value - inPicture[axis]) < 1e-9, `${JSON.stringify(position)}: ${inCircle} and ${inPicture}`));
    }
  }
});

test('dragging moves the picture by as much as the pointer, whatever its zoom and rotation', () => {
  const position = { zoom: 2, rotation: 90, offset: { x: 25, y: -10 } };
  assert.deepEqual(at(imageMatrix({ width: 400, height: 400 }, position, { view: VIEW, size: VIEW, visible: VIEW }), 0, 0), [185, 150]);
});
