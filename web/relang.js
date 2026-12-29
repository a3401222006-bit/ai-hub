// 换语言要整页重新载入。走之前记下停在哪，回来接着；中间一直盖着旧画面（boot.js、style.css），看不到闪。
let read = () => ({});
export const whereAmI = fn => { read = fn };
export function relang() {
  try { sessionStorage.relang = JSON.stringify(read()) } catch {}
  location.replace(location.pathname + location.search); // reload() 不能留住旧画面
}
export function comeBack() {
  try {
    const place = JSON.parse(sessionStorage.relang);
    sessionStorage.removeItem('relang');
    return place;
  } catch { return null }
}
// 新画面摆好了，揭开
export const uncover = () => requestAnimationFrame(() => requestAnimationFrame(() => window.cover?.skipTransition()));
