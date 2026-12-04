// Resolve gallery assets against the pond modules, even when the page is served at /.
const publicRoot=new URL('../',import.meta.url);
export const assetURL=path=>new URL(path,publicRoot).href;
