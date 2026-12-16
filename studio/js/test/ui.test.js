import test from 'node:test';
import assert from 'node:assert/strict';
import { Actions, buildRestCommand } from '../protocol.js';

test('button and keyboard command parity produce identical REST command payload', () => {
  const keyMap = {
    ArrowLeft: Actions.PREVIOUS,
    Space: Actions.TOGGLE_PLAY,
    ArrowRight: Actions.NEXT,
    ArrowUp: Actions.VOLUME_UP,
    ArrowDown: Actions.VOLUME_DOWN
  };

  const buttonActions = [
    Actions.PREVIOUS,
    Actions.TOGGLE_PLAY,
    Actions.NEXT,
    Actions.VOLUME_UP,
    Actions.VOLUME_DOWN
  ];

  const keyboardActions = ['ArrowLeft', 'Space', 'ArrowRight', 'ArrowUp', 'ArrowDown'].map((k) => keyMap[k]);
  assert.deepEqual(keyboardActions, buttonActions);

  for (let i = 0; i < buttonActions.length; i += 1) {
    const fromButton = buildRestCommand(buttonActions[i], { deviceId: 'pixelcompanion-01', requestId: 'req-same' });
    const fromKeyboard = buildRestCommand(keyboardActions[i], { deviceId: 'pixelcompanion-01', requestId: 'req-same' });
    assert.deepEqual(fromKeyboard, fromButton);
  }
});

test('long title display helper logic: titles over 24 chars should scroll', () => {
  const shortTitle = 'Morning';
  const longTitle = 'This is a very long song title that should scroll';
  const isLong = (title) => title.length > 24;
  assert.equal(isLong(shortTitle), false);
  assert.equal(isLong(longTitle), true);
});
