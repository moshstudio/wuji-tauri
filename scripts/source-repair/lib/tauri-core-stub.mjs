/**
 * @param {string} command
 */
export async function invoke(command) {
  if (command.includes('proxy-plugin')) {
    return null;
  }
  if (command.includes('mywebview')) {
    throw new Error('fetchWebview is not available in Node test runner');
  }
  throw new Error(`Tauri invoke is not available in Node test runner: ${command}`);
}

export class Channel {
  onmessage = null;

  onMessage() {}

  send() {}
}
