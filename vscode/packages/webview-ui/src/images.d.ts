/** esbuild puts the picture into the bundle as a data URL. */
declare module '*.png' {
  const url: string;
  export default url;
}
