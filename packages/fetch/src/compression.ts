import imageCompression from 'browser-image-compression';
import imageCompressionCode from './assets/browser-image-compression.js?raw';

export { imageCompression };
export const imageCompressionUrl = URL.createObjectURL(new Blob([imageCompressionCode], {
  type: 'application/javascript',
}));
