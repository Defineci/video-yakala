// Red dot on the popup's settings button when there is something new about the version.
import { autoCheck, onUpdateState, updateState } from './update.js';

async function draw() {
  const { available, installed } = await updateState();
  document.getElementById('settings').classList.toggle('dot', !!(available || installed));
}

onUpdateState(draw);
await draw();
autoCheck(10 * 60e3);
