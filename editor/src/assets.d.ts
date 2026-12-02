// font files are imported as their address (Vite and the Remotion bundler both do this)
declare module '*.ttf' { const url: string; export default url; }
declare module '*.png' { const url: string; export default url; }
declare module '*.mp4' { const url: string; export default url; }
