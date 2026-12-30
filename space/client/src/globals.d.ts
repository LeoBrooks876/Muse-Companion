declare module "*.css";
declare module "*.webp" {
  const src: string;
  export default src;
}
declare module "*.jpg" {
  const src: string;
  export default src;
}
interface ImportMeta {
  glob: (
    pattern: string,
    options?: { query?: string; import?: string },
  ) => Record<string, () => Promise<unknown>>;
}
