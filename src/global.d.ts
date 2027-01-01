// Global Window interface extension
interface Window {
  androidBackCallback?: () => boolean | void | Promise<boolean | void>;
  sendGreeting?: () => void;
}

// Type definitions for @tinymomentum/liquid-glass-vue
declare module '@tinymomentum/liquid-glass-vue' {
  const LiquidGlassContainer: any;
  const LiquidGlassButton: any;
  const LiquidGlassLink: any;
  export { LiquidGlassButton, LiquidGlassContainer, LiquidGlassLink };
}
