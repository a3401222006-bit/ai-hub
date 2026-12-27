// 三家各自画的脸，和桌面水滴同一份画稿；由 launcher/faces 转来，格式：部位|颜色|画法|命令
const ART = {
  claude: {
    离线1: 'eye|ink|s2.4|M -10.5 -1 L -5 -1;eye|ink|s2.4|M 5 -1 L 10.5 -1;mouth|ink|fill|E 0 5 1.4 1.4;still|ink|s2.4|M 9 -12 L 9 -8.5;still|ink|s2.4|M 5 -14 L 5 -9',
    用完1: 'eye|ink|s2.4|M -10.5 -4 L -5 1.5 M -5 -4 L -10.5 1.5;eye|ink|s2.4|M 5 -4 L 10.5 1.5 M 10.5 -4 L 5 1.5;mouth|ink|s2.4|M -5.5 6.5 L 5.5 6.5;mouth|F2818C|fill|M 0.5 7.5 L 5 7.5 L 5 9.5 Q 5 12 2.8 12 Q 0.5 12 0.5 9.5 Z',
    用完2: 'eye|ink|s2.4|M -11 -4 L -4 -4;eye|ink|s2.4|M 4 -4 L 11 -4;drop|A9DDF5|s2.6|M -7.5 -1 L -7.5 7.5;drop|A9DDF5|s2.6|M 7.5 -1 L 7.5 7.5;mouth|ink|s2.4|M -3 7.5 Q 0 3.5 3 7.5',
    用完3: 'eye|ink|s2.4|M -10.5 2 Q -7.5 5 -4.5 2;eye|ink|s2.4|M 4.5 2 Q 7.5 5 10.5 2;mouth|ink|s2.4|E 0 9 2.6 2.4;rise|white|s2.4|M 0 -4 Q -4.5 -6 -4.5 -10 Q -4.5 -14.5 0 -14.5 Q 4.5 -14.5 4.5 -10 Q 4.5 -7 1.5 -6;rise|white|fill|E -1.6 -10 1 1.3;rise|white|fill|E 1.8 -10 1 1.3',
    撞1: 'eye|ink|s2.4|M -10.5 -4.5 L -5 -1.5 L -10.5 1.5;eye|ink|s2.4|M 10.5 -4.5 L 5 -1.5 L 10.5 1.5;mouth|ink|s2.4|M -5 6.5 Q -3.5 4 -1.7 6.5 Q 0 9 1.7 6.5 Q 3.5 4 5 6.5;burst|FFE08A|s2.4|M -3 -9 L -4.5 -13 M 3 -9 L 4.5 -13',
    撞2: 'eye|ink|s2.4|E -7.5 -1.5 3.8 3.8;eye|ink|s2.4|E 7.5 -1.5 3.8 3.8;pupil|ink|fill|E -7.5 -1.5 1.1 1.1;pupil|ink|fill|E 7.5 -1.5 1.1 1.1;mouth|ink|s2.4|M -2.6 8 L 0 5.4 L 2.6 8',
    撞3: 'eye|ink|fill|E -7.5 -1 2 2;eye|ink|s2.4|M 10.5 -4 L 5 -1 L 10.5 2;mouth|ink|s2.4|M -4 7.5 L 4 6;still|ink|s2.4|M -9 -9.5 L -3 -11.5 M -7.5 -13 L -4.5 -8;cheek|ink|s2.4|M 12.5 4 L 11.8 6.5',
    拖1: 'eye|ink|fill|E -7.5 -2 2.6 3.6;eye|ink|fill|E 7.5 -2 2.6 3.6;mouth|ink|s2.4|E 0 7 2.6 3.6;brow|ink|s2.4|M -10 -9.5 Q -7.5 -11 -5 -9.8;brow|ink|s2.4|M 5 -9.8 Q 7.5 -11 10 -9.5',
    拖2: 'eye|ink|fill|E -8 0 1.9 1.9;eye|ink|fill|E 8 0 1.9 1.9;mouth|ink|s2.4|M -1.8 6 L 1.8 6;still|ink|s2.4|M -5 -12.5 L -5 -8 M 0 -14 L 0 -8 M 5 -12.5 L 5 -8;cheek|ink|s2.4|M -12.5 4 L -13.2 6.5;cheek|ink|s2.4|M 12.5 4 L 13.2 6.5',
    等你定1: 'eye|ink|fill|E -8.5 -1 1.9 1.9;eye|ink|fill|E 4 -1 1.9 1.9;mouth|ink|s2.4|E -2.2 6.5 3.4 2.6;float|ink|s2.4|M 7.5 -10 Q 7.8 -13 10.3 -12 Q 12.6 -10.7 10.4 -8.6 Q 9.4 -7.6 9.4 -6.4;float|ink|fill|E 9.4 -2.8 1.4 1.4',
    等你定2: 'eye|ink|s2.4|E -7.5 -1.5 4.4 4.8;eye|ink|s2.4|E 7.5 -1.5 4.4 4.8;pupil|ink|fill|E -7.5 -3.3 1.9 2;pupil|ink|fill|E 7.5 -3.3 1.9 2;mouth|ink|s2.4|M -1.8 8.5 L 1.8 8.5',
    等你定3: 'eye|ink|fill|E -7.5 1 1.9 1.9;eye|ink|fill|E 7.5 1 1.9 1.9;mouth|ink|s2.4|M -2 7 L 2 7;float|ink|fill|E -5 -9.5 1.6 1.6;float|ink|fill|E 0 -9.5 1.6 1.6;float|ink|fill|E 5 -9.5 1.6 1.6',
    做完1: 'eye|ink|s2.4|M -11 0.5 L -7.8 -4 L -4.6 0.5;eye|ink|s2.4|M 4.6 0.5 L 7.8 -4 L 11 0.5;mouth|ink|s2.4|M -3.4 4 L 3.4 4 Q 3.2 9.5 0 9.5 Q -3.2 9.5 -3.4 4 Z;cheek|ink|s2.2|M -12.6 4.4 L -13.4 6.8 M -9 4.4 L -9.8 6.8;cheek|ink|s2.2|M 12.6 4.4 L 13.4 6.8 M 9 4.4 L 9.8 6.8',
    做完2: 'eye|ink|s2.4|M -10.5 -2 Q -7.5 1.5 -4.5 -2;eye|ink|s2.4|M 4.5 -2 Q 7.5 1.5 10.5 -2;mouth|ink|s2.4|M -3 5 Q 0 8.5 3 5;cheek|F7A6A0|fill|E -11 4.5 2.4 1.7;cheek|F7A6A0|fill|E 11 4.5 2.4 1.7',
    做完3: 'eye|ink|fill|E -7.5 -1.5 2 2;eye|ink|s2.4|M 10.5 -4 L 5 -1.5 L 10.5 1;mouth|ink|s2.4|M -5 4.5 Q 0 10.5 5 4.5;burst|FFE08A|fill|M -8 -14 L -6.9 -11.1 L -4 -10 L -6.9 -8.9 L -8 -6 L -9.1 -8.9 L -12 -10 L -9.1 -11.1 Z',
    做完4: 'eye|ink|s2.4|M -10.5 -2 L -5 -2;eye|ink|s2.4|M 5 -2 L 10.5 -2;mouth|ink|s2.4|M -2.6 4.5 Q 1.4 4 0.6 6 Q 0 7 -1 7 Q 2.6 7 1.4 9.3 Q 0.4 10.6 -2.4 9.8;float|white|s2.4|M 6.5 7 Q 9 5 11 6.5 Q 13 8 11 9.5',
    说话1: 'eye|ink|fill|E -8 -1.5 2 2.4;eye|ink|fill|E 8 -1.5 2 2.4;mouth|ink|fill|M -3 3.5 L 3 3.5 Q 3 9.5 0 9.5 Q -3 9.5 -3 3.5 Z;cheek|ink|s2.2|M -12.6 3.4 L -13.4 5.8 M -9 3.4 L -9.8 5.8;cheek|ink|s2.2|M 12.6 3.4 L 13.4 5.8 M 9 3.4 L 9.8 5.8',
    说话2: 'eye|ink|fill|E -8 -0.5 2 2;eye|ink|fill|E 8 -0.5 2 2;mouth|ink|s2.4|M 0 4 L -3.4 9 L 3.4 9 Z;brow|ink|s2.4|M 5.5 -7 Q 8 -8.8 10.5 -7',
    说话3: 'eye|ink|s2.4|M -10.5 -1 L -5 -1;eye|ink|fill|E 8 -1 2 2.4;mouth|ink|s2.4|E 2 6.8 2.7 2.7;float|white|s2.4|M -8 -9.5 L -2 -9.5 M -8 -13 L 2 -13',
    倾听1: 'eye|ink|fill|E -6.5 -1 2.5 3.4;eye|ink|fill|E 8 -1 2.5 3.4;mouth|ink|s2.4|M -1 6.5 L 2.5 6.5;float|white|s2.4|M -12.5 -5.5 Q -14.6 -2.5 -12.8 0.5;still|ink|s2.4|M 0 -9 Q 2.5 -9.6 3.2 -13',
    倾听2: 'eye|ink|s2.4|M -10.5 -1.5 Q -7.5 1.5 -4.5 -1.5;eye|ink|s2.4|M 4.5 -1.5 Q 7.5 1.5 10.5 -1.5;mouth|ink|fill|E 0 5.5 1.5 1.5;cheek|ink|s2.4|M -12.3 4 L -13 6.5 M -8.6 4 L -9.3 6.5;cheek|ink|s2.4|M 12.3 4 L 13 6.5 M 8.6 4 L 9.3 6.5',
    干活1: 'eye|ink|fill|E -7.5 0.5 2 2;eye|ink|fill|E 7.5 0.5 2 2;brow|ink|s2.4|M -11 -7 L -5 -4.5;brow|ink|s2.4|M 11 -7 L 5 -4.5;mouth|ink|s2.4|M -2.6 7.5 L 2.6 7.5',
    干活2: 'eye|ink|s2.4|M -11 -2.5 L -4.5 -2.5;eye|ink|s2.4|M 4.5 -2.5 L 11 -2.5;eye|ink|fill|E -6.8 -0.6 2 2.2;eye|ink|fill|E 8.8 -0.6 2 2.2;mouth|ink|s2.4|M -2 7.5 L 2.5 6.5',
    干活3: 'eye|ink|s2.4|M -10.5 -3.5 L -5 -1 L -10.5 1.5;eye|ink|s2.4|M 10.5 -3.5 L 5 -1 L 10.5 1.5;mouth|ink|s2.4|M -4.5 5 L 4.5 5 L 4.5 9.4 L -4.5 9.4 Z;mouth|ink|s2.2|M 0 5 L 0 9.4;drop|A9DDF5|fill|M 11.5 -12 Q 14 -8 11.5 -7 Q 9 -8 11.5 -12 Z',
    干活4: 'eye|ink|fill|E -8 0.5 2 2.4;eye|ink|fill|E 8 0.5 2 2.4;mouth|ink|s2.4|M -3.4 6 Q 0 9.5 3.4 6;float|FFE08A|s2.4|M 0 -14 L 0 -7 M -3.5 -10.5 L 3.5 -10.5',
    干活5: 'eye|ink|fill|E -8.5 2 1.8 1.8;eye|ink|fill|E 5.5 2 1.8 1.8;mouth|ink|s2.4|M -3 7.5 L 0 7.5;mouth|F2818C|fill|E 1.6 8.6 1.8 2;brow|ink|s2.4|M -10.5 -4 L -6.5 -4;brow|ink|s2.4|M 3.5 -4 L 7.5 -4',
    低额度1: 'eye|ink|fill|E -7.5 0 1.9 1.9;eye|ink|fill|E 7.5 0 1.9 1.9;brow|ink|s2.4|M -11 -4.5 L -6 -7.5;brow|ink|s2.4|M 11 -4.5 L 6 -7.5;mouth|ink|s2.4|M -5.4 7.5 Q -3.6 4.5 -1.8 7.5 Q 0 10 1.8 7.5 Q 3.6 4.5 5.4 7.5',
    低额度2: 'eye|ink|s2.4|E -7.5 -1 3.4 3.4;eye|ink|s2.4|E 7.5 -1 3.4 3.4;mouth|ink|s2.4|M -3.5 6 L 3.5 6 L 3.5 9.5 L -3.5 9.5 Z;drop|A9DDF5|fill|M 12.8 4 Q 15.3 8 12.8 9 Q 10.3 8 12.8 4 Z',
    待机1: 'eye|ink|fill|E -8 -1 2.2 2.2;eye|ink|fill|E 8 -1 2.2 2.2;mouth|ink|s2.4|M -2 5 L 2 5;cheek|ink|s2.2|M -12.6 3.4 L -13.4 5.8 M -9 3.4 L -9.8 5.8;cheek|ink|s2.2|M 12.6 3.4 L 13.4 5.8 M 9 3.4 L 9.8 5.8',
    待机2: 'eye|ink|fill|E -8.5 -0.5 2.8 2.8;eye|ink|fill|E 8.5 -0.5 2.8 2.8;mouth|ink|fill|E 0 5.5 1.3 1.3',
    待机3: 'eye|ink|s2.4|E -7.5 -1.5 4.4 4.2;eye|ink|s2.4|E 7.5 -1.5 4.4 4.2;pupil|ink|fill|E -5.6 -1.5 2.2 2.8;pupil|ink|fill|E 9.4 -1.5 2.2 2.8;mouth|ink|s2.4|M 1 6.5 L 4 6.5',
    待机4: 'eye|ink|s2.4|M -10.5 -4.5 L -5.5 -2;eye|ink|s2.4|M 10.5 -4.5 L 5.5 -2;mouth|ink|s2.4|E 0 6 4 5.2;mouth|F2818C|fill|E 0 8.4 2.4 1.7;cheek|ink|s2.2|M -12.6 3.4 L -13.4 5.8 M -9 3.4 L -9.8 5.8;cheek|ink|s2.2|M 12.6 3.4 L 13.4 5.8 M 9 3.4 L 9.8 5.8',
    待机5: 'eye|ink|s2.4|M -10.5 0 Q -7.5 -4 -4.5 0;eye|ink|s2.4|M 4.5 0 Q 7.5 -4 10.5 0;mouth|ink|s2.4|M -2 4 Q 1.8 3.8 0.8 5.6 Q 0.4 6.4 -0.8 6.4 Q 2.4 6.4 1.4 8.6 Q 0.5 9.8 -1.8 9;rise|white|fill|E 5 -7.5 2 1.6;rise|white|s2.4|M 6.3 -8 L 6.3 -13.5 L 10 -12',
    待机6: 'eye|ink|s2.4|M -11 -2.5 L -4.5 -2.5;eye|ink|s2.4|M 4.5 -2.5 L 11 -2.5;eye|ink|fill|M -9.5 -2.5 L -5 -2.5 Q -5 1.5 -7.2 1.5 Q -9.5 1.5 -9.5 -2.5 Z;eye|ink|fill|M 6 -2.5 L 10.5 -2.5 Q 10.5 1.5 8.2 1.5 Q 6 1.5 6 -2.5 Z;mouth|ink|s2.4|M -4 6 Q 1.5 9.5 5.5 4.5',
    待机7: 'eye|ink|s2.4|M -11 -3 Q -6.5 -4 -4 -1.5;eye|ink|s2.4|M 4 -3 Q 8.5 -4 11 -1.5;pupil|ink|fill|E -5.6 -0.5 2 2;pupil|ink|fill|E 9.4 -0.5 2 2;mouth|ink|s2.4|M 0 5.5 Q 2.5 6 3.5 8',
    待机8: 'eye|ink|fill|E -7.5 -2 2 2;eye|ink|fill|E 7.5 -2 2 2;mouth|ink|s2.4|M -4.6 4 Q -4.4 7.5 -2.3 7.5 Q 0 7.5 0 4.5 Q 0 7.5 2.3 7.5 Q 4.4 7.5 4.6 4;cheek|F7A6A0|fill|E -11 4 2.6 1.8;cheek|F7A6A0|fill|E 11 4 2.6 1.8',
    犯困1: 'eye|ink|s2.4|M -11 -1 L -4.5 -1;eye|ink|s2.4|M 4.5 1 L 11 1;pupil|ink|fill|E -7.7 1 1.9 1.7;mouth|ink|s2.4|M -1.6 7 Q 0 5.8 1.6 7;drop|A9DDF5|fill|E 3.6 9.4 1.5 1.9',
    睡着1: 'eye|ink|s2.4|M -10.5 0 Q -7.5 3.5 -4.5 0;eye|ink|s2.4|M 4.5 0 Q 7.5 3.5 10.5 0;mouth|ink|s2.4|M -1.6 6.5 L 1.6 6.5;rise|white|s2.4|M 3 -13.5 L 8 -13.5 L 3 -8 L 8 -8;cheek|ink|s2.2|M -12.6 4.4 L -13.4 6.8 M -9 4.4 L -9.8 6.8;cheek|ink|s2.2|M 12.6 4.4 L 13.4 6.8 M 9 4.4 L 9.8 6.8',
    睡着2: 'eye|ink|s2.4|M -10.5 1 L -5 1;eye|ink|s2.4|M 5 1 L 10.5 1;mouth|ink|s2.4|M -3 6.5 Q 0 4.5 3 6.5;float|A9DDF5|s2.4|E 6 8.5 3 3;rise|white|s2.4|M -7 -13 L -2.5 -13 L -7 -8 L -2.5 -8'
  },
  codex: {
    离线1: 'eye|ink|s2.4|M -11 -2 L -5 -2;eye|ink|s2.4|M 11 -2 L 5 -2;mouth|ink|s2.4|M -4 4 L 4 4',
    用完1: 'eye|ink|s2.4|M -10 -5 L -5 0 M -5 -5 L -10 0;eye|ink|s2.4|M 10 -5 L 5 0 M 5 -5 L 10 0;mouth|ink|s2.4|M -3 4 L 3 6;cheek|ink|s2.4|M -14 3 L -11 3 M -13 7 L -10 7;cheek|ink|s2.4|M 14 3 L 11 3 M 13 7 L 10 7',
    用完2: 'eye|ink|s2.4|M -11 -4 L -5 -4 M -8 -4 L -8 6;eye|ink|s2.4|M 11 -4 L 5 -4 M 8 -4 L 8 6;mouth|ink|s2.4|M -5 7 Q 0 1 5 7',
    用完3: 'eye|ink|s2.4|M -10 -2.5 L -5 2.5 M -5 -2.5 L -10 2.5;eye|ink|s2.4|M 5 -2.5 L 10 2.5 M 10 -2.5 L 5 2.5;mouth|ink|s2.4|E 0 8 2.6 2.4;rise|white|fill|M -3.6 -4.6 L -3.6 -10.5 Q -3.6 -15 0 -15 Q 3.6 -15 3.6 -10.5 L 3.6 -4.6 L 1.2 -6.4 L -1.2 -4.6 Z M -1.5 -12 Q -0.5 -12 -0.5 -10.5 Q -0.5 -9 -1.5 -9 Q -2.5 -9 -2.5 -10.5 Q -2.5 -12 -1.5 -12 Z M 1.5 -12 Q 2.5 -12 2.5 -10.5 Q 2.5 -9 1.5 -9 Q 0.5 -9 0.5 -10.5 Q 0.5 -12 1.5 -12 Z',
    撞1: 'eye|ink|s2.4|M -11 -4 L -5 -1 L -11 2;eye|ink|s2.4|M 11 -4 L 5 -1 L 11 2;mouth|ink|s2.4|E 0 6.5 3 3;burst|FFE08A|s2.4|M -5 -9 L -7 -12.5 M 0 -9.5 L 0 -14 M 5 -9 L 7 -12.5',
    撞2: 'eye|ink|s2.4|M -10 -5 L -5 0 M -5 -5 L -10 0;eye|ink|s2.4|E 8 -2 3.6 3.6;mouth|ink|s2.4|M -6 6 Q -4 2 -1 5 Q 1 8 5 4',
    撞3: 'eye|ink|s2.4|M -12 0 L -5 -4;eye|ink|s2.4|M 11 -5 L 5 -2 L 11 1;mouth|ink|s2.4|M -5 3 L 5 3 L 5 9 L -5 9 Z M 0 3 L 0 9;brow|ink|s2.4|M -10 -9 L -5 -7;brow|ink|s2.4|M 10 -9 L 5 -7',
    拖1: 'eye|ink|s2.4|E -8 -2 3.6 3.6;eye|ink|s2.4|E 8 -2 3.6 3.6;mouth|ink|s2.4|E 0 7 3 4',
    拖2: 'eye|ink|s2.4|M -11 -3 Q -8 3 -5 -3;eye|ink|s2.4|M 11 -3 Q 8 3 5 -3;mouth|ink|s2.4|M -6 6 Q -4 2 -1 5 Q 1 8 5 4;brow|ink|s2.4|M -10 -7 L -5 -10;brow|ink|s2.4|M 10 -7 L 5 -10',
    等你定1: 'eye|ink|fill|E -8 1 2 2.6;eye|ink|s2.4|M 4 0.5 L 11 0.5;pupil|ink|fill|M 5.8 0.5 L 10.6 0.5 Q 10.6 4.5 8.2 4.5 Q 5.8 4.5 5.8 0.5 Z;mouth|ink|s2.4|M -3.4 7 L 2.6 8.4;float|ink|s2.4|M 5 -11 Q 5.4 -14.2 8 -13 Q 10.2 -11.6 8.2 -9.8 Q 7.4 -9 7.4 -8;float|ink|fill|E 7.4 -4.4 1.4 1.4',
    等你定2: 'eye|ink|s2.4|E -8 -2 3.6 3.6;eye|ink|s2.4|E 8 -2 3.6 3.6;pupil|ink|fill|E -8 -2 1.1 1.1;pupil|ink|fill|E 8 -2 1.1 1.1;mouth|ink|s2.4|M -3 5 Q 0 10 3 5',
    等你定3: 'eye|ink|s2.4|M -12 -3 L -5 -3;pupil|ink|fill|M -9.4 -3 L -4.6 -3 Q -4.6 1 -7 1 Q -9.4 1 -9.4 -3 Z;eye|ink|s2.4|M 12 -3 L 5 -3;pupil|ink|fill|M 4.6 -3 L 9.4 -3 Q 9.4 1 7 1 Q 4.6 1 4.6 -3 Z;mouth|ink|s2.4|M -4 4 L 4 4;brow|ink|s2.4|M -10 -9 L -5 -7;brow|ink|s2.4|M 10 -9 L 5 -7',
    做完1: 'eye|ink|s2.4|M -12 -2 L -5 -2;pupil|ink|fill|M -10.4 -2 L -5.6 -2 Q -5.6 2 -8 2 Q -10.4 2 -10.4 -2 Z;eye|ink|s2.4|M 5 -2 L 12 -2;pupil|ink|fill|M 6.6 -2 L 11.4 -2 Q 11.4 2 9 2 Q 6.6 2 6.6 -2 Z;mouth|ink|s2.4|M -4 5.5 Q 1 9.5 5.6 5;burst|FFE08A|fill|M 7 -14.5 L 8.12 -11.62 L 11 -10.5 L 8.12 -9.38 L 7 -6.5 L 5.88 -9.38 L 3 -10.5 L 5.88 -11.62 Z',
    做完2: 'eye|ink|s2.4|M -11 -1 Q -8 -8 -5 -1;eye|ink|s2.4|M 11 -1 Q 8 -8 5 -1;mouth|ink|s2.4|M -4 3 L 4 3 Q 4 10 0 10 Q -4 10 -4 3 Z;cheek|ink|s2.4|M -14 3 L -11 3 M -13 7 L -10 7;cheek|ink|s2.4|M 14 3 L 11 3 M 13 7 L 10 7',
    做完3: 'eye|ink|s2.4|M -11 -3 Q -8 3 -5 -3;eye|ink|s2.4|M 11 -3 Q 8 3 5 -3;mouth|ink|s2.4|M -4 6 Q 1 7 5 3',
    做完4: 'eye|ink|s2.4|M -11 -1 Q -8 -8 -5 -1;eye|ink|s2.4|M 11 -5 L 5 -2 L 11 1;mouth|ink|s2.4|M -7 3 L 7 3 Q 6 9 0 9 Q -6 9 -7 3 Z M -2 3 L -2 8 M 2 3 L 2 8',
    说话1: 'eye|ink|fill|E -8 -2 2 2.6;eye|ink|fill|E 8 -2 2 2.6;mouth|ink|s2.4|E 0 5 3 3;cheek|ink|s2.4|M -14 3 L -11 3 M -13 7 L -10 7;cheek|ink|s2.4|M 14 3 L 11 3 M 13 7 L 10 7',
    说话2: 'eye|ink|s2.4|M -12 -3 L -5 -3;pupil|ink|fill|M -9.4 -3 L -4.6 -3 Q -4.6 1 -7 1 Q -9.4 1 -9.4 -3 Z;eye|ink|s2.4|E 8 -2 3.6 3.6;mouth|ink|s2.4|M -4 8 L 0 3 L 5 8 Z',
    说话3: 'eye|ink|s2.4|M -11 -2 L -5 -2;eye|ink|s2.4|M 11 -2 L 5 -2;mouth|ink|s2.4|M -5 3 Q 1 1 6 4 Q 4 10 -5 3',
    倾听1: 'eye|ink|s2.4|E -8 -2 3.6 3.6;eye|ink|fill|E 8 -2 2 2.6;pupil|ink|fill|E -8 -2 1.1 1.1;mouth|ink|s2.4|M -4 4 L 4 4',
    倾听2: 'eye|ink|s2.4|M -11 -1 Q -8 -8 -5 -1;eye|ink|fill|E 8 -2 2 2.6;mouth|ink|s2.4|M -4 4 L 4 4',
    干活1: 'eye|ink|fill|E -8 -2 2 2.6;eye|ink|fill|E 8 -2 2 2.6;mouth|ink|s2.4|M -4 6 Q 1 7 5 3;brow|ink|s2.4|M -10 -9 L -5 -7;brow|ink|s2.4|M 10 -9 L 5 -7',
    干活2: 'eye|ink|s2.4|M -11 -5 L -5 -2 L -11 1;eye|ink|s2.4|M 11 -5 L 5 -2 L 11 1;mouth|ink|s2.4|M -5 3 L 5 3 L 5 9 L -5 9 Z M 0 3 L 0 9;cheek|ink|s2.4|M -14 3 L -11 3 M -13 7 L -10 7;cheek|ink|s2.4|M 14 3 L 11 3 M 13 7 L 10 7',
    干活3: 'eye|ink|s2.4|M -12 -3 L -5 -3;pupil|ink|fill|M -9.4 -3 L -4.6 -3 Q -4.6 1 -7 1 Q -9.4 1 -9.4 -3 Z;eye|ink|fill|E 8 -2 2 2.6;mouth|ink|s2.4|M -5 7 Q 0 1 5 7;drop|A9DDF5|fill|E 9 -10 2 3',
    干活4: 'eye|ink|s2.4|M -11 0 Q -8 -6 -5 0;eye|ink|s2.4|E 8 -1.5 3.6 3.6;mouth|ink|s2.4|M -4 4 L 4 4 Q 4 11 0 11 Q -4 11 -4 4 Z;burst|FFE08A|fill|M 0 -15 L 1.12 -12.12 L 4 -11 L 1.12 -9.88 L 0 -7 L -1.12 -9.88 L -4 -11 L -1.12 -12.12 Z',
    干活5: 'eye|ink|s2.4|E -8 -2 3.6 3.6;eye|ink|s2.4|E 8 -2 3.6 3.6;pupil|ink|fill|E -8 -2 1.1 1.1;pupil|ink|fill|E 8 -2 1.1 1.1;mouth|ink|s2.4|M -3 6 L 3 6',
    低额度1: 'eye|ink|fill|E -8 -2 2 2.6;eye|ink|s2.4|M 11 -2 L 5 -2;mouth|ink|s2.4|M -6 6 Q -4 2 -1 5 Q 1 8 5 4;drop|A9DDF5|fill|E 9 -10 2 3',
    低额度2: 'eye|ink|fill|E -7.5 -1.5 2 2.6;eye|ink|fill|E 7.5 -1.5 2 2.6;brow|ink|s2.4|M -11 -7 L -5.5 -9.6;brow|ink|s2.4|M 11 -7 L 5.5 -9.6;mouth|ink|s2.4|M -4 10 L -2.4 4 L 2.4 4 L 4 10 Z;drop|A9DDF5|fill|M 13 0 Q 15.4 4 13 5.2 Q 10.6 4 13 0 Z',
    待机1: 'eye|ink|s2.4|M -12 -3 L -5 -3;pupil|ink|fill|M -9.4 -3 L -4.6 -3 Q -4.6 1 -7 1 Q -9.4 1 -9.4 -3 Z;eye|ink|s2.4|M 12 -3 L 5 -3;pupil|ink|fill|M 4.6 -3 L 9.4 -3 Q 9.4 1 7 1 Q 4.6 1 4.6 -3 Z;mouth|ink|s2.4|M -4 6 Q 1 7 5 3;cheek|ink|s2.4|M -14 3 L -11 3 M -13 7 L -10 7;cheek|ink|s2.4|M 14 3 L 11 3 M 13 7 L 10 7',
    待机2: 'eye|ink|s2.4|E -8 -2 3.6 3.6;eye|ink|s2.4|E 8 -2 3.6 3.6;mouth|ink|fill|E 0 5 1.6 1.6',
    待机3: 'eye|ink|s2.4|E -7.8 -1 4.2 4;eye|ink|s2.4|E 7.8 -1 4.2 4;pupil|ink|fill|E -9.6 -1 2 2.4;pupil|ink|fill|E 6 -1 2 2.4;mouth|ink|s2.4|M -5 7 L -1 6',
    待机4: 'eye|ink|s2.4|M -11 -3 Q -8 3 -5 -3;eye|ink|s2.4|M 11 -3 Q 8 3 5 -3;mouth|ink|s2.4|E 0 5 4 6',
    待机5: 'eye|ink|s2.4|M -11 -1 Q -8 3 -5 -1;eye|ink|s2.4|M 5 -1 Q 8 3 11 -1;mouth|ink|s2.4|E 0 6.5 2.7 2.7;cheek|ink|s2.2|M -14 3.5 L -11 3.5 M -13 7 L -10.4 7;cheek|ink|s2.2|M 14 3.5 L 11 3.5 M 13 7 L 10.4 7;rise|white|fill|E 4.6 -7.8 2 1.6;rise|white|s2.4|M 5.9 -8.2 L 5.9 -13.6 L 9.6 -12.2',
    待机6: 'eye|ink|s2.4|M -12 -3 L -5 -3;pupil|ink|fill|M -9.4 -3 L -4.6 -3 Q -4.6 1 -7 1 Q -9.4 1 -9.4 -3 Z;eye|ink|s2.4|M 11 -1 Q 8 -8 5 -1;mouth|ink|s2.4|M -7 3 L 7 3 Q 6 9 0 9 Q -6 9 -7 3 Z M -2 3 L -2 8 M 2 3 L 2 8',
    待机7: 'eye|ink|s2.4|M -12 -2 L -5 -2;pupil|ink|fill|M -12.4 -2 L -7.6 -2 Q -7.6 2 -10 2 Q -12.4 2 -12.4 -2 Z;eye|ink|s2.4|M 12 -2 L 5 -2;pupil|ink|fill|M 7.6 -2 L 12.4 -2 Q 12.4 2 10 2 Q 7.6 2 7.6 -2 Z;mouth|ink|s2.4|M -5 7 Q 0 1 5 7;brow|ink|s2.4|M -10 -9 L -5 -7;brow|ink|s2.4|M 10 -9 L 5 -7',
    待机8: 'eye|ink|fill|E -8 -2 2 2.6;eye|ink|s2.4|M 11 -5 L 5 -2 L 11 1;mouth|ink|s2.4|M -5 3 Q 0 11 5 3;cheek|ink|s2.4|M -14 3 L -11 3 M -13 7 L -10 7;cheek|ink|s2.4|M 14 3 L 11 3 M 13 7 L 10 7',
    犯困1: 'eye|ink|s2.4|M -12 0 L -5 0;pupil|ink|fill|M -10.4 0 L -5.6 0 Q -5.6 4 -8 4 Q -10.4 4 -10.4 0 Z;eye|ink|s2.4|M 5 1.5 L 11.5 1.5;mouth|ink|s2.4|M -4 8 Q -2.4 5.4 0 7.4 Q 2 9.2 4 7;rise|white|s2.4|M 4.5 -12.5 L 9.5 -12.5 L 4.5 -7.5 L 9.5 -7.5',
    睡着1: 'eye|ink|s2.4|M -11 0 Q -8 4 -5 0;eye|ink|s2.4|M 5 0 Q 8 4 11 0;mouth|ink|fill|E 0 7 1.5 1.5;cheek|ink|s2.2|M -14 3.5 L -11 3.5 M -13 7 L -10.4 7;cheek|ink|s2.2|M 14 3.5 L 11 3.5 M 13 7 L 10.4 7;rise|white|s2.4|M 3 -13.5 L 8 -13.5 L 3 -8 L 8 -8',
    睡着2: 'eye|ink|s2.4|M -11 -2 L -5 -2;eye|ink|s2.4|M 11 -2 L 5 -2;mouth|ink|s2.4|M -5 5 Q -2 1 1 5 Q 3 8 6 4;cheek|ink|s2.4|M -14 3 L -11 3 M -13 7 L -10 7;cheek|ink|s2.4|M 14 3 L 11 3 M 13 7 L 10 7'
  },
  antigravity: {
    离线1: 'eye|ink|s2.4|M -10.4 0.6 L -5 -1.4;eye|ink|s2.4|M 10.4 0.6 L 5 -1.4;mouth|ink|s2.4|M -2.8 6.4 Q 0 4.8 2.8 6.4;cheek|ink|s2.4|M -12.6 3.8 Q -14.4 6.2 -11.4 8;cheek|ink|s2.4|M 12.6 3.8 Q 14.4 6.2 11.4 8',
    用完1: 'eye|ink|s2.4|M -7.4 -1.6 Q -4.6 -1.6 -5.0 -3.6 Q -7.6 -6.8 -10.8 -3.6 Q -12.8 -0.6 -10.0 1.8 Q -7.0 3.6 -4.4 1.6;eye|ink|s2.4|M 7.4 -1.6 Q 4.6 -1.6 5.0 -3.6 Q 7.6 -6.8 10.8 -3.6 Q 12.8 -0.6 10.0 1.8 Q 7.0 3.6 4.4 1.6;mouth|ink|s2.4|M -4.4 5.8 Q -1.6 4.4 1.2 6.0 Q 3.2 7.0 4.6 5.4;cheek|ink|s2.4|M -12.6 4.0 Q -14.2 6.2 -11.6 8.2;cheek|ink|s2.4|M 12.6 4.0 Q 14.2 6.2 11.6 8.2',
    用完2: 'brow|ink|s2.4|M -10.8 -7.2 Q -8.0 -7.6 -5.2 -9.4;brow|ink|s2.4|M 10.8 -7.2 Q 8.0 -7.6 5.2 -9.4;eye|ink|s2.4|M -10.8 -3.6 L -4.6 -3.6 M -7.7 -3.6 L -7.7 2.2;eye|ink|s2.4|M 10.8 -3.6 L 4.6 -3.6 M 7.7 -3.6 L 7.7 2.2;drop|A9DDF5|s2.4|M -11.6 -0.2 Q -12.6 3.0 -11.0 6.2;drop|A9DDF5|s2.4|M 11.6 -0.2 Q 12.6 3.0 11.0 6.2;mouth|ink|s2.4|M -3.8 8.4 Q 0 0.4 3.8 8.4 Z',
    用完3: 'eye|ink|s2.4|E -7.4 0.8 2.8 3.2;eye|ink|s2.4|E 7.4 0.8 2.8 3.2;mouth|ink|s2.4|E 0 7.6 2.6 3.0;rise|A9DDF5|fill|M 6.0 -13.4 C 9.2 -10.8 9.2 -7.2 6.0 -7.2 C 2.8 -7.2 2.8 -10.8 6.0 -13.4 Z;rise|A9DDF5|s2.4|M 1.4 -4.6 Q 3.6 -6.4 2.4 -8.2',
    撞1: 'eye|ink|s2.4|M -10.6 -2.8 L -5.0 0.0 L -10.6 2.8;eye|ink|s2.4|M 10.6 -2.8 L 5.0 0.0 L 10.6 2.8;mouth|ink|s2.4|M -4.6 6.6 Q -2.3 4.2 0 6.6 Q 2.3 9.0 4.6 6.6;cheek|ink|s2.4|M -12.6 3.4 Q -14.4 5.8 -11.8 7.8;cheek|ink|s2.4|M 12.6 3.4 Q 14.4 5.8 11.8 7.8;burst|FFE08A|fill|M 8.2 -13.6 Q 9.1 -10.9 11.8 -10.0 Q 9.1 -9.1 8.2 -6.4 Q 7.3 -9.1 4.6 -10.0 Q 7.3 -10.9 8.2 -13.6 Z',
    撞2: 'eye|ink|s2.4|E -7.6 -1.4 3.2 3.2;eye|ink|s2.4|M 5.0 -4.0 L 10.2 1.2 M 10.2 -4.0 L 5.0 1.2;mouth|ink|s2.4|E -0.6 6.4 2.8 2.6;burst|ink|s2.4|M -9.8 -7.4 L -11.4 -9.4;burst|ink|s2.4|M -6.4 -9.0 L -7.0 -11.8',
    撞3: 'brow|ink|s2.4|M -10.6 -5.2 Q -7.8 -5.4 -5.4 -7.8;brow|ink|s2.4|M 10.6 -5.2 Q 7.8 -5.4 5.4 -7.8;eye|ink|s2.4|M -10.6 1.2 Q -7.8 -3.6 -4.8 -1.4;eye|ink|s2.4|M 10.6 1.2 Q 7.8 -3.6 4.8 -1.4;mouth|ink|s2.4|M -3.4 6.8 Q 0 3.0 3.4 6.8;drop|A9DDF5|fill|M -10.8 1.6 Q -15.0 1.2 -14.8 3.8 Q -14.4 5.6 -10.8 1.6 Z;drop|A9DDF5|fill|M 10.8 1.6 Q 15.0 1.2 14.8 3.8 Q 14.4 5.6 10.8 1.6 Z',
    拖1: 'eye|ink|s2.4|E -7.4 -2.2 3.4 3.6;eye|ink|s2.4|E 7.4 -2.2 3.4 3.6;pupil|ink|fill|E -7.4 -1.4 1.2 1.2;pupil|ink|fill|E 7.4 -1.4 1.2 1.2;mouth|ink|s2.4|M -4.2 6.8 Q -2.1 2.8 0 5.6 Q 2.1 2.8 4.2 6.8;cheek|ink|s2.4|M -12.6 4.4 Q -14.4 7.0 -11.4 8.6;cheek|ink|s2.4|M 12.6 4.4 Q 14.4 7.0 11.4 8.6',
    拖2: 'eye|ink|s2.4|M -10.4 -4.6 Q -7.6 -1.0 -4.8 -2.2;eye|ink|s2.4|M 10.4 -4.6 Q 7.6 -1.0 4.8 -2.2;mouth|ink|s2.4|M -2.0 2.6 C 2.8 1.2 2.8 5.6 -0.8 5.6 C 2.8 5.6 2.8 10.0 -2.0 8.6;cheek|ink|s2.4|M -12.4 2.8 Q -14.2 5.4 -11.4 7.6;cheek|ink|s2.4|M 12.4 2.8 Q 14.2 5.4 11.4 7.6;drop|A9DDF5|fill|M 10.2 -12.8 Q 12.4 -9.2 10.2 -7.8 Q 8.0 -9.2 10.2 -12.8 Z',
    等你定1: 'brow|ink|s2.4|M -10.2 -5.4 Q -7.4 -8.4 -4.6 -5.4;eye|ink|fill|E -7.4 2.0 2.1 3.3;eye|ink|fill|E 7.4 2.0 2.1 3.3;mouth|ink|s2.4|E -0.8 8.0 2.6 2.6;float|ink|s2.4|M 5.4 -11.4 C 5.6 -13.6 9.6 -13.6 9.4 -10.8 C 9.2 -9.4 7.4 -9.4 7.4 -8.2;float|ink|fill|E 7.4 -4.6 1.3 1.3',
    等你定2: 'eye|ink|fill|M -7.4 -4.1 Q -4.4 -4.1 -4.4 -0.4 Q -4.4 3.6 -7.4 3.6 Q -10.4 3.6 -10.4 -0.4 Q -10.4 -4.1 -7.4 -4.1 Z M -6.800000000000001 -3 Q -5.5 -3 -5.5 -1.6 Q -5.5 -0.2 -6.800000000000001 -0.2 Q -8.1 -0.2 -8.1 -1.6 Q -8.1 -3 -6.800000000000001 -3 Z;eye|ink|fill|M 7.4 -4.1 Q 10.4 -4.1 10.4 -0.4 Q 10.4 3.6 7.4 3.6 Q 4.4 3.6 4.4 -0.4 Q 4.4 -4.1 7.4 -4.1 Z M 8.0 -3 Q 9.3 -3 9.3 -1.6 Q 9.3 -0.2 8.0 -0.2 Q 6.7 -0.2 6.7 -1.6 Q 6.7 -3 8.0 -3 Z;mouth|ink|s2.4|M -3.8 4.4 L 3.8 4.4 Q 0 12.4 -3.8 4.4 Z;cheek|ink|s2.4|M -12.4 2.2 Q -14.6 5.2 -11.4 7.6;cheek|ink|s2.4|M 12.4 2.2 Q 14.6 5.2 11.4 7.6;float|FFE08A|fill|M 8.2 -13.6 Q 9.0 -11.0 11.6 -10.2 Q 9.0 -9.4 8.2 -6.8 Q 7.4 -9.4 4.8 -10.2 Q 7.4 -11.0 8.2 -13.6 Z',
    等你定3: 'pupil|ink|fill|E -7.5 -1.0 2.0 2.0;pupil|ink|fill|E 7.5 -1.0 2.0 2.0;eye|ink|s2.4|M -10.6 -2.6 L -4.4 -2.6;eye|ink|s2.4|M 10.6 -2.6 L 4.4 -2.6;mouth|ink|s2.4|M -2.0 2.8 C 2.8 1.4 2.8 5.6 -0.8 5.6 C 2.8 5.6 2.8 9.8 -2.0 8.4;cheek|F7A6A0|fill|E -12.6 4.0 2.2 2.0;cheek|F7A6A0|fill|E 12.6 4.0 2.2 2.0',
    做完1: 'eye|ink|s2.4|M -10.6 0.6 Q -7.6 -5.4 -4.6 0.6;eye|ink|s2.4|M 10.6 0.6 Q 7.6 -5.4 4.6 0.6;mouth|ink|s2.4|M -4.4 4.0 Q -2.2 8.8 0 4.4 Q 2.2 8.8 4.4 4.0;cheek|ink|s2.4|M -12.6 2.6 Q -14.8 5.2 -11.6 7.4;cheek|ink|s2.4|M 12.6 2.6 Q 14.8 5.2 11.6 7.4;burst|FFE08A|fill|M -8.4 -13.8 Q -7.5 -11.1 -4.8 -10.2 Q -7.5 -9.3 -8.4 -6.6 Q -9.3 -9.3 -12.0 -10.2 Q -9.3 -11.1 -8.4 -13.8 Z',
    做完2: 'eye|ink|s2.4|M -10.6 -4.0 L -5.0 -1.4 L -10.6 1.2;eye|ink|s2.4|M 10.6 -4.0 L 5.0 -1.4 L 10.6 1.2;mouth|ink|s2.4|M -4.6 3.4 L 4.6 3.4 Q 0 12.2 -4.6 3.4 Z;cheek|F7A6A0|fill|E -12.6 4.8 2.1 1.7;cheek|F7A6A0|fill|E 12.6 4.8 2.1 1.7',
    做完3: 'eye|ink|s2.4|M -10.2 -2.2 Q -7.4 2.2 -4.6 -2.2;eye|ink|s2.4|M 10.2 -2.2 Q 7.4 2.2 4.6 -2.2;mouth|ink|s2.4|M -3.8 4.8 Q 0 8.4 3.8 4.8;cheek|ink|s2.4|M -12.4 2.2 Q -14.4 5.0 -11.4 7.4;cheek|ink|s2.4|M 12.4 2.2 Q 14.4 5.0 11.4 7.4;drop|A9DDF5|fill|M 11.4 -10.2 Q 13.6 -6.8 11.4 -5.4 Q 9.2 -6.8 11.4 -10.2 Z',
    做完4: 'eye|ink|fill|E -7.4 -1.6 2.2 3.4;eye|ink|s2.4|M 10.6 -4.0 L 5.2 -1.4 L 10.6 1.2;mouth|F2818C|fill|M -0.4 5.8 Q 2.2 11.0 4.0 5.4 Z;mouth|ink|s2.4|M -4.4 4.2 Q 0 7.6 4.4 4.2;cheek|ink|s2.4|M -14.2 1.0 Q -14.4 6.2 -10.4 7.8;cheek|ink|s2.4|M 14.2 1.0 Q 14.4 6.2 10.4 7.8',
    说话1: 'eye|ink|fill|E -7.4 -1.6 2.1 3.3;eye|ink|fill|E 7.4 -1.6 2.1 3.3;mouth|ink|s2.4|E 0 6.2 2.8 3.2;cheek|ink|s2.4|M -12.4 1.8 Q -14.6 4.8 -11.6 7.2;cheek|ink|s2.4|M 12.4 1.8 Q 14.6 4.8 11.6 7.2',
    说话2: 'eye|ink|s2.4|M -10.4 0.2 Q -7.4 -4.6 -4.4 0.2;eye|ink|s2.4|M 10.4 0.2 Q 7.4 -4.6 4.4 0.2;mouth|ink|s2.4|M -3.8 3.6 L 3.8 3.6 Q 0 11.6 -3.8 3.6 Z;cheek|F7A6A0|fill|E -12.6 4.0 2.0 1.7;cheek|F7A6A0|fill|E 12.6 4.0 2.0 1.7',
    说话3: 'brow|ink|s2.4|M -10.4 -7.2 Q -7.4 -9.8 -4.4 -7.4;eye|ink|fill|E -7.4 -1.4 2.2 3.4;eye|ink|s2.4|M 4.8 0.2 Q 7.6 -4.6 10.4 0.2;mouth|ink|s2.4|M -2.0 2.6 C 2.8 1.2 2.8 5.6 -0.8 5.6 C 2.8 5.6 2.8 10.0 -2.0 8.6;cheek|ink|s2.4|M -12.4 2.0 Q -14.6 5.0 -11.4 7.4;cheek|ink|s2.4|M 12.4 2.0 Q 14.6 5.0 11.4 7.4',
    倾听1: 'brow|ink|s2.4|M -9.8 -6.4 Q -6.8 -9.0 -4.2 -6.8;brow|ink|s2.4|M 9.8 -6.4 Q 6.8 -9.0 4.2 -6.8;eye|ink|fill|E -6.8 -0.4 2.0 3.2;eye|ink|fill|E 6.8 -0.4 2.0 3.2;mouth|ink|s2.4|M -3.6 4.4 Q -1.8 8.4 0 4.8 Q 1.8 8.4 3.6 4.4;cheek|ink|s2.4|E -12.0 5.0 2.6 2.6;cheek|ink|s2.4|E 12.0 5.0 2.6 2.6',
    倾听2: 'eye|ink|s2.4|E -7.4 -1.0 3.2 3.6;eye|ink|s2.4|E 7.4 -1.0 3.2 3.6;pupil|ink|fill|E -6.4 -1.6 1.6 1.8;pupil|ink|fill|E 8.4 -1.6 1.6 1.8;mouth|ink|s2.4|M -2.8 5.6 Q 0 8.4 2.8 5.6;cheek|F7A6A0|fill|E -12.6 4.8 2.0 1.6;cheek|F7A6A0|fill|E 12.6 4.8 2.0 1.6',
    干活1: 'brow|ink|s2.4|M -10.8 -7.4 L -4.6 -5.2;brow|ink|s2.4|M 10.8 -7.4 L 4.6 -5.2;eye|ink|fill|E -7.4 0.0 2.1 3.0;eye|ink|fill|E 7.4 0.0 2.1 3.0;mouth|ink|s2.4|M -2.8 5.2 Q 0 7.4 2.8 5.2;cheek|ink|s2.4|M -12.6 3.6 Q -14.2 7.0 -9.8 7.6;cheek|ink|s2.4|M 12.6 3.6 Q 14.2 7.0 9.8 7.6',
    干活2: 'brow|ink|s2.4|M -11.0 -6.4 L -4.6 -3.8;brow|ink|s2.4|M 11.0 -6.4 L 4.6 -3.8;eye|ink|s2.4|M -10.4 -0.8 L -5.0 0.4;eye|ink|s2.4|M 10.4 -0.8 L 5.0 0.4;mouth|ink|s2.4|M -3.2 4.2 L 3.2 4.2 L 4.4 9.0 L -4.4 9.0 Z;cheek|F7A6A0|fill|E -12.6 4.4 2.1 1.7;cheek|F7A6A0|fill|E 12.6 4.4 2.1 1.7',
    干活3: 'brow|ink|s2.4|M -9.6 -5.4 Q -7.0 -6.2 -4.2 -8.0;brow|ink|s2.4|M 9.6 -5.4 Q 7.0 -6.2 4.2 -8.0;eye|ink|fill|E -6.6 -0.2 2.0 3.0;eye|ink|fill|E 6.6 -0.2 2.0 3.0;mouth|ink|s2.4|M -4.6 6.4 Q -2.4 4.0 0 6.4 Q 2.4 8.8 4.6 6.4;drop|A9DDF5|fill|M 12.4 -5.6 Q 15.0 -1.2 12.4 0.6 Q 9.8 -1.2 12.4 -5.6 Z',
    干活4: 'burst|FFE08A|fill|M 0 -14.8 Q 1.0 -11.4 4.0 -10.4 Q 1.0 -9.4 0 -6.0 Q -1.0 -9.4 -4.0 -10.4 Q -1.0 -11.4 0 -14.8 Z;brow|ink|s2.4|M -11.2 -4.8 Q -8.8 -7.8 -6.2 -5.6;brow|ink|s2.4|M 11.2 -4.8 Q 8.8 -7.8 6.2 -5.6;eye|ink|fill|E -7.4 1.0 2.3 3.5;eye|ink|fill|E 7.4 1.0 2.3 3.5;mouth|ink|s2.4|M -3.8 4.8 L 3.8 4.8 L 0 9.8 Z',
    干活5: 'eye|ink|s2.4|M -10.6 -2.6 Q -7.6 -0.8 -4.6 -2.0;eye|ink|s2.4|M 10.6 -2.6 Q 7.6 -0.8 4.6 -2.0;mouth|ink|s2.4|M -4.2 3.8 Q -2.2 8.4 0 4.2 Q 2.2 8.4 4.2 3.8;cheek|ink|s2.4|M -12.2 2.4 Q -14.2 6.0 -10.6 8.0;cheek|ink|s2.4|M 12.2 2.4 Q 14.2 6.0 10.6 8.0',
    低额度1: 'eye|ink|s2.4|E -7.4 -1.8 3.2 3.2;eye|ink|s2.4|E 7.4 -1.8 3.2 3.2;pupil|ink|fill|E -7.4 -1.8 1.2 1.2;pupil|ink|fill|E 7.4 -1.8 1.2 1.2;mouth|ink|s2.4|M -4.4 4.6 L 4.4 4.6 L 4.4 8.8 L -4.4 8.8 Z;drop|A9DDF5|fill|M 11.6 3.0 Q 14.0 6.8 11.6 8.4 Q 9.2 6.8 11.6 3.0 Z',
    低额度2: 'brow|ink|s2.4|M -8.6 -6.2 L -4.4 -8.4;brow|ink|s2.4|M 8.6 -6.2 L 4.4 -8.4;eye|ink|fill|E -6.2 -1.2 2.0 3.0;eye|ink|fill|E 6.2 -1.2 2.0 3.0;mouth|ink|s2.4|E 0 6.2 2.8 3.6;burst|ink|s2.4|M -12.6 -5.4 L -11.6 1.4;burst|ink|fill|E -11.1 5.4 1.4 1.4;burst|ink|s2.4|M 12.6 -5.4 L 11.6 1.4;burst|ink|fill|E 11.1 5.4 1.4 1.4',
    待机1: 'eye|ink|fill|E -7.4 -1.4 2.1 3.3;eye|ink|fill|E 7.4 -1.4 2.1 3.3;mouth|ink|s2.4|M -4.2 3.8 Q -2.2 8.6 0 4.2 Q 2.2 8.6 4.2 3.8;cheek|ink|s2.4|M -12.4 1.6 Q -14.8 4.6 -11.4 7.0;cheek|ink|s2.4|M 12.4 1.6 Q 14.8 4.6 11.4 7.0',
    待机2: 'brow|ink|s2.4|M -10.4 -7.2 L -6.4 -7.2;brow|ink|s2.4|M 10.4 -7.2 L 6.4 -7.2;eye|ink|fill|E -8.4 -1.0 2.5 2.5;eye|ink|fill|E 8.4 -1.0 2.5 2.5;mouth|ink|fill|E 0 4.6 1.5 1.5',
    待机3: 'eye|ink|s2.4|E -7.4 -1.2 3.3 3.3;eye|ink|s2.4|E 7.4 -1.2 3.3 3.3;pupil|ink|fill|E -9.0 -1.2 1.7 2.0;pupil|ink|fill|E 5.8 -1.2 1.7 2.0;mouth|ink|s2.4|M -5.4 4.6 Q -3.6 8.6 -1.6 5.0 Q 0.4 8.6 2.2 4.6',
    待机4: 'brow|ink|s2.4|M -10.6 -8.2 Q -7.8 -10.4 -5.0 -8.0;brow|ink|s2.4|M 10.6 -8.2 Q 7.8 -10.4 5.0 -8.0;eye|ink|s2.4|M -10.8 -4.4 Q -7.8 -1.2 -4.8 -3.6;eye|ink|s2.4|M 10.8 -4.4 Q 7.8 -1.2 4.8 -3.6;mouth|ink|s2.4|E 0 5.4 3.8 5.2;drop|A9DDF5|fill|M -10.8 -2.2 Q -14.6 -1.0 -13.8 1.6 Q -11.8 2.4 -10.8 -2.2 Z',
    待机5: 'eye|ink|s2.4|M -10.6 1.4 Q -7.6 -3.2 -4.6 1.4;eye|ink|s2.4|M 10.6 1.4 Q 7.6 -3.2 4.6 1.4;mouth|ink|s2.4|M -2.2 3.8 C 2.8 2.4 2.8 6.8 -1.0 6.8 C 2.8 6.8 2.8 11.2 -2.2 9.8;cheek|ink|s2.4|M -12.4 3.4 Q -14.4 6.2 -11.2 8.4;cheek|ink|s2.4|M 12.4 3.4 Q 14.4 6.2 11.2 8.4;rise|FFE08A|fill|E 6.0 -7.2 2.2 1.7;rise|FFE08A|s2.4|M 7.8 -7.4 L 7.8 -12.8 Q 10.6 -12.2 11.0 -9.8',
    待机6: 'pupil|ink|fill|E -7.4 -0.4 2.0 1.8;pupil|ink|fill|E 7.4 -0.4 2.0 1.8;eye|ink|s2.4|M -10.8 -3.0 L -4.4 -1.4;eye|ink|s2.4|M 10.8 -3.0 L 4.4 -1.4;mouth|ink|s2.4|M -4.2 5.4 Q 0.4 8.8 5.4 3.6;burst|FFE08A|fill|M 10.6 2.0 Q 11.3 4.5 13.6 5.2 Q 11.3 5.9 10.6 8.4 Q 9.9 5.9 7.6 5.2 Q 9.9 4.5 10.6 2.0 Z',
    待机7: 'pupil|ink|fill|E -5.8 -0.2 1.9 1.9;pupil|ink|fill|E 9.6 -0.2 1.9 1.9;eye|ink|s2.4|M -10.8 -2.0 L -4.6 -2.0;eye|ink|s2.4|M 4.6 -2.0 L 10.8 -2.0;mouth|ink|s2.4|M -1.4 6.2 Q 1.6 4.8 4.0 6.4',
    待机8: 'eye|ink|s2.4|M -10.4 -3.8 L -5.0 -1.4 L -10.4 1.0;eye|ink|s2.4|M 10.4 -3.8 L 5.0 -1.4 L 10.4 1.0;mouth|ink|s2.4|M -2.0 2.6 C 2.8 1.2 2.8 5.6 -0.8 5.6 C 2.8 5.6 2.8 10.0 -2.0 8.6;cheek|F7A6A0|fill|E -12.8 4.4 2.1 1.7;cheek|F7A6A0|fill|E 12.8 4.4 2.1 1.7;cheek|ink|s2.4|M -9.2 7.4 Q -10.4 10.8 -6.4 10.4;cheek|ink|s2.4|M 9.2 7.4 Q 10.4 10.8 6.4 10.4',
    犯困1: 'brow|ink|s2.4|M -10.8 -4.8 Q -7.6 -5.8 -4.8 -7.2;brow|ink|s2.4|M 10.8 -4.8 Q 7.6 -5.8 4.8 -7.2;pupil|ink|fill|E -7.4 0.4 2.0 1.6;pupil|ink|fill|E 7.4 0.4 2.0 1.6;eye|ink|s2.4|M -10.6 -0.4 L -4.4 -2.4;eye|ink|s2.4|M 10.6 -0.4 L 4.4 -2.4;mouth|ink|s2.4|E 0 6.8 2.6 2.6',
    睡着1: 'eye|ink|s2.4|M -10.4 0.0 Q -7.4 4.0 -4.4 0.0;eye|ink|s2.4|M 10.4 0.0 Q 7.4 4.0 4.4 0.0;mouth|ink|s2.4|M -3.0 6.2 Q 0 8.6 3.0 6.2;cheek|F7A6A0|fill|E -12.6 5.0 2.0 1.6;cheek|F7A6A0|fill|E 12.6 5.0 2.0 1.6;rise|ink|s2.4|M 5.6 -11.4 L 10.2 -11.4 L 5.6 -7.0 L 10.2 -7.0',
    睡着2: 'eye|ink|s2.4|M -10.4 -1.4 L -4.8 -1.4;eye|ink|s2.4|M 10.4 -1.4 L 4.8 -1.4;mouth|ink|s2.4|M -2.2 5.4 Q 0.4 4.2 2.4 5.6;float|A9DDF5|s2.4|E 6.8 6.8 3.6 3.6;rise|ink|s2.4|M -9.8 -11.4 L -5.4 -11.4 L -9.8 -7.2 L -5.4 -7.2'
  }
};

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n };
// 软件里的状态 → 画稿里的表情；同一状态有几张时按 key 固定挑一张，不会一刷新就变脸
const MOODS = {
  idle: ['待机1', '待机2', '待机3', '待机5', '待机6', '待机8'], think: ['干活1', '干活2', '干活3', '干活4', '干活5'], write: ['说话1', '说话2', '说话3'], listen: ['倾听1', '倾听2'],
  wait: ['等你定1', '等你定2', '等你定3'], done: ['做完1', '做完2', '做完3', '做完4'], error: ['撞1', '撞2', '撞3'], low: ['低额度1', '低额度2'], out: ['用完1', '用完2', '用完3'],
  sleep: ['睡着1', '睡着2'], sleepy: ['犯困1'], off: ['离线1']
};
const THIN = .78; // 和水滴 face.cs 里是同一个数
const cache = new Map();
// 外接 AI 自己画的，从后台来（格式见 server/art/guide.md），桌面水滴用的是同一份
const OWN = new Map(), FISH = new Map();
export const NAMES = Object.keys(ART.claude);
let given = '';
export function setArt(arts, keep = true) {
  const text = JSON.stringify(arts ?? {});
  if (text === given) return;
  given = text; OWN.clear(); FISH.clear(); cache.clear();
  for (const [id, art] of Object.entries(arts ?? {})) {
    if (typeof art !== 'string' || Object.hasOwn(ART, id)) continue;
    const faces = {};
    for (const block of art.split('@').slice(1)) {
      const [name, ...rows] = block.trim().split('\n');
      if (name.startsWith('小鱼')) FISH.set(id, rows); else faces[name] = rows.join(';');
    }
    if (NAMES.every(n => faces[n])) OWN.set(id, faces);
  }
  if (keep) try { localStorage.setItem('hub:ai-art', text) } catch { }
  if (typeof document !== 'undefined') for (const box of document.querySelectorAll('.face')) if (box.who && !Object.hasOwn(ART, box.who)) { box.mood = ''; setMood(box, ...box.args) }
}
export function artwork(id) {
  return Object.hasOwn(ART, id) || OWN.has(id) ? id : pick(Object.keys(ART), id);
}
export function fish(id) {
  if (!FISH.has(id)) return null;
  const box = svg('svg', { viewBox: '0 0 120 80', width: 72, height: 48, 'aria-hidden': 'true' });
  for (const row of FISH.get(id)) {
    const [, color, alpha, d] = row.split('|'), e = /^E (\S+) (\S+) (\S+) (\S+)$/.exec(d), paint = { fill: '#' + color, 'fill-opacity': alpha };
    box.append(e ? svg('ellipse', { ...paint, cx: e[1], cy: e[2], rx: e[3], ry: e[4] }) : svg('path', { ...paint, d }));
  }
  return box;
}
function parse(provider, name) {
  provider = artwork(provider);
  const id = provider + name;
  if (!cache.has(id)) cache.set(id, ((OWN.get(provider) ?? ART[provider])?.[name] || '').split(';').filter(Boolean).map(row => {
    const [part, color, draw, d] = row.split('|'), e = /^E (\S+) (\S+) (\S+) (\S+)/.exec(d);
    const paint = color === 'ink' ? 'var(--ink)' : color === 'white' ? '#fff' : '#' + color;
    return { part, tag: e ? 'ellipse' : 'path', attrs: { class: 'f-' + part, ...(draw === 'fill' ? { fill: paint, 'fill-rule': 'evenodd' } : { fill: 'none', stroke: paint, 'stroke-width': draw.slice(1) * THIN, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      ...(e ? { cx: e[1], cy: e[2], rx: e[3], ry: e[4] } : { d }) } };
  }));
  return cache.get(id);
}
const pick = (list, key) => { let h = 0; for (const c of key) h = h * 31 + c.charCodeAt(0) >>> 0; return list[h % list.length] };

// 一颗带脸的水滴。只有传了 live 才会动（眨眼、道具轻飘），列表里的一律静止
export function face(provider, mood = 'idle', { size = 32, live = false, key = '', label = '' } = {}) {
  const box = svg('svg', { viewBox: '-20 -20 40 40', width: size, height: size, class: `face p-${provider}${live ? ' live' : ''}` });
  if (label) { box.setAttribute('role', 'img'); box.setAttribute('aria-label', label) } else box.setAttribute('aria-hidden', 'true');
  box.append(svg('circle', { class: 'f-body', r: 19 }), svg('ellipse', { class: 'f-shine', cx: -7, cy: -12.5, rx: 5, ry: 2.4, transform: 'rotate(-28 -7 -12.5)' }));
  const g = svg('g', { class: 'f-draw' });
  box.append(g); box.mood = '';
  setMood(box, provider, mood, key);
  return box;
}
// 指定某一张，设置页里预览用
export function sample(provider, name, size = 32) {
  const box = face(provider, 'idle', { size });
  box.querySelector('.f-draw').replaceChildren(...parse(provider, name).map(p => svg(p.tag, p.attrs)));
  box.who = '';
  return box;
}
// 换表情只换里面的线条，外面的水滴不重画
export function setMood(box, provider, mood, key = '') {
  const name = pick(MOODS[mood] || MOODS.idle, key + mood);
  box.who = provider; box.args = [provider, mood, key];
  if (box.mood === name) return;
  box.mood = name;
  box.querySelector('.f-draw').replaceChildren(...parse(provider, name).map(p => svg(p.tag, p.attrs)));
}
try { setArt(JSON.parse(localStorage.getItem('hub:ai-art')), false) } catch { }
