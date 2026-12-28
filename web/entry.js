// 等词表就绪后再执行各模块的顶层代码。
import './i18n.js';
await import('./app.js');
