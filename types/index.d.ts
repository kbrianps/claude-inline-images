export type TViewing = string | null

declare module 'claude-code' {
  interface PluginState {
    'inline-images': { viewing: Shaped<TViewing> }
  }
}
