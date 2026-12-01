// Recommendation 8: the device side of visitor memory. Nothing is stored unless the visitor ticks
// "Remember this conversation on this device". The token is random, kept per assistant, and every storage
// access is guarded because browsers can block or clear storage at any time.
const keyFor = workspaceKey => `detent_memory_${workspaceKey}`;

export function readMemoryToken(workspaceKey) {
  try {
    const value = localStorage.getItem(keyFor(workspaceKey)) || '';
    return /^[a-f0-9]{64}$/.test(value) ? value : '';
  } catch {
    return '';
  }
}

// Only a cryptographically random token is used. If the browser cannot provide one, memory stays off.
export function createMemoryToken(workspaceKey) {
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(keyFor(workspaceKey), token);
    return localStorage.getItem(keyFor(workspaceKey)) === token ? token : '';
  } catch {
    return '';
  }
}

export function clearMemoryToken(workspaceKey) {
  try {
    localStorage.removeItem(keyFor(workspaceKey));
  } catch {
    // Storage is unavailable; there is nothing on this device to remove.
  }
}
