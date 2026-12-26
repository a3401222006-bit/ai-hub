// 三家各自画的脸，和桌面水滴同一份画稿；由 launcher/faces 转来，格式：部位|颜色|画法|命令
const ART = {
  claude: {
    离线1: 'eye|ink|s2.8|M -10 1 L -5 1;eye|ink|s2.8|M 5 1 L 10 1;mouth|ink|s2.6|M -2 7 L 2 7;still|ink|s2.6|M 0 -9 Q -6 -10 -8 -6',
    用完1: 'eye|ink|s2.8|M -10 -3 L -5 2 M -5 -3 L -10 2;eye|ink|s2.8|M 5 -3 L 10 2 M 10 -3 L 5 2;mouth|ink|s2.6|M -4 7 L 4 7;mouth|F2818C|fill|M -0.5 7.5 L 4.500 7.500 Q 5 13 2 13 Q -0.5 13 -0.5 7.5 Z;still|ink|s2.6|M 0 -9 Q 6 -12 9 -8',
    用完2: 'eye|ink|s2.6|M -10 0 Q -7.5 -3 -5 0;eye|ink|s2.6|M 5 0 Q 7.5 -3 10 0;mouth|ink|s2.6|M -4 9 Q 0 4 4 9;brow|ink|s2.4|M -11 -4 L -6 -7 M 6 -7 L 11 -4;drop|A9DDF5|fill|E -9 4 1.8 2.6;drop|A9DDF5|fill|E 9 4 1.8 2.6',
    撞1: 'eye|ink|s2.8|M -10 -4 L -5 -1 L -10 2;eye|ink|s2.8|M 10 -4 L 5 -1 L 10 2;mouth|ink|fill|E 0 7 2.6 2.6;burst|FFE08A|s2.4|M -4 -9 L -6 -14 M 0 -9 L 0 -15 M 4 -9 L 6 -14',
    撞2: 'eye|ink|s2.4|E -7 -1 3.4 3.4;eye|ink|fill|E -7 -1 1 1;eye|ink|s2.4|E 7 -1 3.4 3.4;eye|ink|fill|E 7 -1 1 1;mouth|ink|s2.6|M -5 8 L -2.500 6 L 0 8 L 2.5 6 L 5 8;still|ink|s2.6|M 0 -9 L -3 -12 L 3 -13 L 0 -16',
    拖1: 'eye|white|fill|E -7 -2 4.4 5;eye|white|fill|E 7 -2 4.4 5;pupil|ink|fill|E -7 -2 2.2 2.6;pupil|ink|fill|E 7 -2 2.2 2.6;mouth|ink|fill|E 0 8 2.6 3.6;still|ink|s2.6|M 0 -9 L 0 -15.500',
    等你定1: 'eye|ink|fill|E -9 1 2.6 3.600;eye|ink|fill|E 3 1 2.6 3.6;mouth|ink|s2.6|M -5 8 Q -2 10 1 7;float|ink|s2.8|M 6 -9 C 5 -15 13 -14 11.5 -9.5 Q 11 -7.5 9 -7;float|ink|fill|E 9.5 -2.8 1.500 1.5',
    等你定2: 'eye|white|fill|E -7 0 4.6 5;eye|white|fill|E 7 0 4.6 5;pupil|ink|fill|E -7 -1.2 2.800 3.2;pupil|ink|fill|E 7 -1.2 2.8 3.2;mouth|ink|s2.6|M -2.5 9 Q 0 7.5 2.5 9;float|ink|s3|M 0 -15 L 0 -10.5;float|ink|fill|E 0 -6.8 1.5 1.5',
    做完1: 'eye|ink|s2.8|M -10.500 1 Q -7.500 -5 -4.500 1;eye|ink|s2.8|M 4.5 1 Q 7.5 -5 10.5 1;mouth|ink|fill|M -5 5 L 5 5 Q 4 12.5 0 12.5 Q -4 12.5 -5 5 Z;cheek|F7A6A0|fill|E -12 5 2.4 1.6;cheek|F7A6A0|fill|E 12 5 2.4 1.6;burst|FFE08A|fill|M -8 -14 L -6.8 -11.200 L -4 -10 L -6.8 -8.8 L -8 -6 L -9.2 -8.8 L -12 -10 L -9.2 -11.2 Z;burst|FFE08A|fill|M 8 -14 L 9.2 -11.2 L 12 -10 L 9.2 -8.8 L 8 -6 L 6.8 -8.8 L 4 -10 L 6.8 -11.2 Z',
    做完2: 'eye|ink|s2.8|M -10 0 Q -7.5 3 -5 0;eye|ink|s2.8|M 5 0 Q 7.5 3 10 0;mouth|ink|s2.8|M -5 6 Q 0 12 5 6;cheek|F7A6A0|fill|E -11.5 5 2.4 1.6;cheek|F7A6A0|fill|E 11.5 5 2.4 1.6;burst|FF8FA0|fill|M 0 -6.500 C -8 -11 -4 -16.5 0 -12.5 C 4 -16.5 8 -11 0 -6.5 Z',
    说话1: 'eye|ink|fill|E -7.5 -2 2.6 3.6;eye|ink|fill|E 7.5 -2 2.6 3.6;mouth|ink|fill|E 0 6.5 4 4;still|ink|s2.6|M 0 -9 Q -1 -14 4 -14',
    说话2: 'eye|ink|fill|E -7.5 -1 2.6 3.6;eye|ink|fill|E 7.5 -1 2.6 3.6;brow|ink|s2.4|M 5 -8 Q 8 -10 11 -7;mouth|ink|fill|M -4 5 L 5 4 Q 4 11.5 0 11 Q -3 10.500 -4 5 Z;float|white|fill|E -9 -10 1.3 1.300;float|white|fill|E -5 -11.500 1.3 1.3;float|white|fill|E -1 -12 1.3 1.3',
    倾听1: 'eye|ink|fill|E -7.5 -1 3 4.2;eye|ink|fill|E 7.5 -1 3 4.2;mouth|ink|s2.6|M -2.5 7 Q 0 9 2.5 7;still|ink|s2.6|M 0 -9 Q 6 -10 7 -14;float|white|s2.4|M 13.5 -4 Q 15.5 -1 13.5 2',
    干活1: 'eye|ink|fill|E -7.500 0 2.600 2.600;eye|ink|fill|E 7.5 0 2.6 2.6;brow|ink|s2.6|M -11 -7 L -5 -4.5 M 5 -4.5 L 11 -7;mouth|ink|s2.6|M -3 7.5 L 3 7.5',
    干活2: 'eye|ink|s2.8|M -10.5 -1 L -5 -1;eye|ink|s2.8|M 5 -1 L 10.5 -1;mouth|ink|s2.6|M -4 7 Q -1 9 2 7;mouth|F2818C|fill|E 3 8.5 2 2.4;still|ink|s2.6|M 0 -9 Q -5 -11 -5 -15;drop|A9DDF5|fill|M 11 -12 Q 14 -7 11 -6 Q 8 -7 11 -12 Z',
    干活3: 'eye|ink|fill|E -7.5 1 2.6 3.6;eye|ink|fill|E 7.5 1 2.6 3.6;mouth|ink|s2.6|M -4 8 Q 0 11.5 4 8;float|FFE08A|fill|E 0 -10 4 4;float|FFE08A|s2.4|M -8 -8 L -7 -8 M 8 -8 L 7 -8',
    低额度1: 'eye|ink|fill|E -7 1 2.4 3;eye|ink|fill|E 7 1 2.4 3;brow|ink|s2.6|M -11 -4 L -5 -7.5 M 5 -7.5 L 11 -4;mouth|ink|s2.6|M -5 8.5 Q -2.5 5.500 0 8 Q 2.5 10.5 5 7.5;drop|A9DDF5|fill|M 13 -8 Q 16 -3 13 -2 Q 10 -3 13 -8 Z',
    待机1: 'eye|ink|fill|E -7.5 -1 2.6 3.6;eye|ink|fill|E 7.5 -1 2.6 3.6;mouth|ink|s2.6|M -3 6 Q 0 9 3 6;still|ink|s2.6|M 0 -9 Q -2 -14 3 -14.5',
    待机2: 'eye|ink|fill|E -7.5 0 1.8 1.8;eye|ink|fill|E 7.5 0 1.8 1.8;mouth|ink|s2.6|M -1.500 7 L 1.5 7;still|ink|s2.6|M 0 -9 Q 1 -13 -3 -14.5',
    待机3: 'eye|white|fill|E -7 -1 4.2 4.4;eye|white|fill|E 7 -1 4.2 4.4;pupil|ink|fill|E -5.5 -1 2.4 3;pupil|ink|fill|E 8.5 -1 2.4 3;mouth|ink|s2.6|M -1 7.5 L 4 7;still|ink|s2.6|M 0 -9 Q 3 -14 7 -13',
    待机4: 'eye|ink|s2.6|M -10.5 -3 L -5 -1.5;eye|ink|s2.6|M 10.5 -3 L 5 -1.5;mouth|ink|fill|E 0 7 4 5;mouth|F2818C|fill|E 0 9.8 2.4 1.800;drop|A9DDF5|fill|E 12 0 1.6 2.2',
    待机5: 'eye|ink|s2.8|M -10 0 Q -7.5 -4 -5 0;eye|ink|s2.8|M 5 0 Q 7.5 -4 10 0;mouth|ink|s2.6|E 0 7 1.6 1.6;rise|white|fill|E 5.5 -8 2 1.600;rise|white|s2.4|M 7 -8 L 7 -14 L 10.5 -12.5',
    犯困1: 'eye|ink|fill|M -10.5 0 L -4.5 0 Q -5 4.5 -7.5 4.5 Q -10 4.5 -10.5 0 Z;eye|ink|s2.8|M 4.5 2 L 10.5 2;mouth|ink|fill|E 0 9 1.6 1.4;still|ink|s2.6|M 0 -9 Q 4 -11 7 -9',
    睡着1: 'eye|ink|s2.8|M -10.5 1 Q -7.5 5 -4.5 1;eye|ink|s2.8|M 4.5 1 Q 7.5 5 10.5 1;mouth|ink|s2.4|M -1.8 8.5 Q 0 9.8 1.8 8.5;still|ink|s2.6|M -2 -9 Q -6 -11 -8 -8;rise|white|s2.4|M 5 -14 L 10 -14 L 5 -8.5 L 10 -8.5'
  },
  codex: {
    离线1: 'still|ink|s2.4|E -6 0 4.5 4;still|ink|s2.4|E 6 0 4.5 4;still|ink|s2.4|M -1.5 0 Q 0 -1 1.5 0;mouth|ink|s2.6|M -3 8 L 3 8',
    用完1: 'still|ink|s2.4|E -6 -1 4.5 4.5;still|ink|s2.4|E 6 -1 4.5 4.5;still|ink|s2.4|M -1.5 -1 Q 0 -2 1.5 -1;eye|ink|s2.4|M -8 -1 L -4 -1 M 4 -1 L 8 -1;mouth|ink|s2.6|M -4 9 Q 0 5 4 9',
    用完2: 'still|ink|s2.4|E -6 1 4.5 4;still|ink|s2.4|E 6 1 4.5 4;still|ink|s2.4|M -1.5 1 Q 0 0 1.5 1;eye|ink|s2.4|M -8 0 L -4 2 M -8 2 L -4 0 M 4 0 L 8 2 M 4 2 L 8 0;mouth|ink|fill|E 0 9 3.5 2.5;drop|white|fill|M 11 -10 Q 6 -4 11 -4 Q 15 -4 11 -10 Z',
    撞1: 'still|ink|s2.6|E -6 -2 4.5 4;still|ink|s2.6|E 6 -2 4.5 4;still|ink|s2.4|M -1.5 -2 L 1.5 -2;eye|ink|s2.4|M -8 -4 L -5 -2 L -8 0 M 8 -4 L 5 -2 L 8 0;mouth|ink|fill|E 0 7 3 4;burst|white|s2.4|M -3 -11 L 3 -11 M 0 -14 L 0 -8',
    撞2: 'still|ink|s2.4|E -6 0 4.5 4.5;still|ink|s2.4|E 6 -2 4.5 4.5;still|ink|s2.4|M -1.5 0 L 1.5 -2;eye|ink|s2.4|M -6 0 Q -4 -2 -4 1 C -4 4 -10 3 -9 -1 M 6 -2 Q 8 -4 8 -1 C 8 2 2 1 3 -3;mouth|ink|s2.6|M -5 8 L -2 6 L 1 9 L 5 7;burst|white|s2.4|M -9 -10 L -5 -8 M -5 -12 L -9 -7',
    拖1: 'still|ink|s2.4|E -6 -3 4.5 5;still|ink|s2.4|E 6 -3 4.5 5;still|ink|s2.4|M -1.5 -3 Q 0 -4 1.5 -3;pupil|ink|fill|E -6 -4.5 2 2.4;pupil|ink|fill|E 6 -4.5 2 2.4;mouth|ink|fill|E 0 6 2.6 4.8;cheek|F69D91|s2.6|M -11 4 L -9 5 M 9 5 L 11 4',
    等你定1: 'still|ink|s2.4|E -6 1 4.5 4.5;still|ink|s2.4|E 6 1 4.5 4.5;still|ink|s2.4|M -1.5 1 Q 0 0 1.5 1;pupil|ink|fill|E -5 0 2 2.4;pupil|ink|fill|E 7 0 2 2.4;mouth|ink|s2.4|M -3 9 Q 0 10 3 7;float|ink|s2.4|M 2 -10 C 2 -15 10 -14 8 -10 Q 7 -9 5 -8;float|ink|fill|E 5 -5.5 1.25 1.25',
    等你定2: 'still|ink|s2.4|E -6 -1 4.5 4.5;still|ink|s2.4|E 6 -1 4.5 4.5;still|ink|s2.4|M -1.5 -1 Q 0 -2 1.5 -1;pupil|ink|fill|E -7 -1 2 2.3;pupil|ink|fill|E 5 -1 2 2.3;brow|ink|s2.4|M -10 -8 Q -7 -12 -3 -9 M 3 -8 L 8 -8;mouth|ink|s2.6|M -4 8 Q -2 6 0 8 Q 2 10 4 8',
    做完1: 'still|ink|s2.4|E -6 0 4.5 4.5;still|ink|s2.4|E 6 0 4.5 4.5;still|ink|s2.4|M -1.5 0 Q 0 -1 1.5 0;eye|ink|s2.4|M -8 1 Q -6 -3 -4 1 M 4 1 Q 6 -3 8 1;mouth|ink|fill|M -5 7 Q 0 9 5 6 C 4 14 -3 14 -5 7 Z;burst|white|fill|M 0 -15 L 1.5 -11 L 5 -10 L 1.5 -9 L 0 -6 L -1.5 -9 L -5 -10 L -1.5 -11 Z;cheek|F69D91|fill|E -10 6 2.5 1.5;cheek|F69D91|fill|E 10 6 2.5 1.5',
    做完2: 'still|ink|s2.4|E -6 -1 4.5 4.5;still|ink|s2.4|E 6 -1 4.5 4.5;still|ink|s2.4|M -1.5 -1 Q 0 -2 1.5 -1;pupil|ink|fill|E -6 -1 2.2 2.7;eye|ink|s2.6|M 4 0 Q 6 -3 8 -1;mouth|ink|s2.8|M -5 7 Q 1 12 6 5;burst|white|s2.4|M 5 -10 L 8 -8 L 11 -11',
    说话1: 'still|ink|s2.4|E -6 -2 4.5 4.5;still|ink|s2.4|E 6 -2 4.5 4.5;still|ink|s2.4|M -1.5 -2 Q 0 -3 1.5 -2;pupil|ink|fill|E -6 -2 2 2.6;pupil|ink|fill|E 6 -2 2 2.6;brow|ink|s2.4|M -9 -9 Q -6 -12 -3 -9;mouth|ink|fill|M -5 5 Q 0 6 5 4 C 5 12 -4 13 -5 5 Z',
    说话2: 'still|ink|s2.4|E -6 -2 4.5 4.5;still|ink|s2.4|E 6 -2 4.5 4.5;still|ink|s2.4|M -1.5 -2 Q 0 -3 1.5 -2;pupil|ink|fill|E -5 -2 2 2.5;pupil|ink|fill|E 7 -2 2 2.5;brow|ink|s2.4|M 3 -9 Q 6 -12 9 -9;mouth|ink|s2.6|E 1 7 2.8 3.2',
    倾听1: 'still|ink|s2.4|E -6 -1 4.5 5;still|ink|s2.4|E 6 -1 4.5 5;still|ink|s2.4|M -1.5 -1 Q 0 -2 1.5 -1;pupil|ink|fill|E -5 -1 2.3 3;pupil|ink|fill|E 7 -1 2.3 3;mouth|ink|s2.4|M -3 8 Q 0 10 3 8;float|white|s2.4|M 12 -7 Q 16 -3 13 2;brow|ink|s2.4|M 2 -9 Q 5 -12 8 -10',
    干活1: 'still|ink|s2.4|E -6 -1 4.5 4;still|ink|s2.4|E 6 -1 4.5 4;still|ink|s2.4|M -1.5 -1 L 1.5 -1;pupil|ink|fill|E -7 0 2 2;pupil|ink|fill|E 5 0 2 2;brow|ink|s2.6|M -10 -9 L -3 -6 M 3 -6 L 10 -9;mouth|ink|s2.6|M -5 8 L 1 8 L 4 6',
    干活2: 'still|ink|s2.4|E -6 1 4.5 4;still|ink|s2.4|E 6 1 4.5 4;still|ink|s2.4|M -1.5 1 L 1.5 1;pupil|ink|fill|E -5 2 2 2;pupil|ink|fill|E 7 2 2 2;brow|ink|s2.4|M -9 -6 L -3 -5 M 3 -5 L 9 -6;mouth|ink|s2.6|M -4 8 L 4 8;float|white|s2.4|M -8 -11 L -2 -11 M 2 -11 L 5 -11',
    干活3: 'still|ink|s2.4|E -6 2 4.5 4.5;still|ink|s2.4|E 6 2 4.5 4.5;still|ink|s2.4|M -1.5 2 Q 0 1 1.5 2;pupil|ink|fill|E -6 1 2 2.5;pupil|ink|fill|E 6 1 2 2.5;mouth|ink|s2.6|M -4 9 Q 0 12 4 8;float|FFF1A3|fill|M -2 -6 C -9 -14 8 -16 3 -7 L 2 -5 L -2 -5 Z;float|ink|s2.4|M -1.5 -3 L 1.5 -3',
    低额度1: 'still|ink|s2.4|E -6 0 4.5 4;still|ink|s2.4|E 6 0 4.5 4;still|ink|s2.4|M -1.5 0 Q 0 -1 1.5 0;pupil|ink|fill|E -6 1 1.8 2;pupil|ink|fill|E 6 1 1.8 2;brow|ink|s2.4|M -10 -6 L -4 -9 M 4 -9 L 9 -7;drop|white|fill|M 11 -11 C 10 -8 6 -5 10 -4 C 15 -4 12 -9 11 -11 Z;mouth|ink|s2.6|M -4 9 Q -1 5 4 9',
    待机1: 'still|ink|s2.4|E -6 -1 4.5 4.8;still|ink|s2.4|E 6 -1 4.5 4.8;still|ink|s2.4|M -1.5 -1 Q 0 -2.5 1.5 -1;pupil|ink|fill|E -6 -1 2 2.8;pupil|ink|fill|E 6 -1 2 2.8;brow|ink|s2.4|M 3 -9 Q 6 -11 9 -9;mouth|ink|s2.6|M -4 7 Q 0 11 5 6;cheek|F69D91|s2.4|M -11 5 L -9 6 M 9 6 L 11 5',
    待机2: 'still|ink|s2.4|E -6 0 4.5 4.8;still|ink|s2.4|E 6 0 4.5 4.8;still|ink|s2.4|M -1.5 0 Q 0 -1.5 1.5 0;pupil|ink|fill|E -6 0 1.5 1.5;pupil|ink|fill|E 6 0 1.5 1.5;mouth|ink|fill|E 0 9 1.8 1.8',
    待机3: 'still|ink|s2.4|E -6 -1 4.5 4.5;still|ink|s2.4|E 6 -1 4.5 4.5;still|ink|s2.4|M -1.5 -1 Q 0 -2 1.5 -1;pupil|ink|fill|E -8 -1 1.9 2.5;pupil|ink|fill|E 4 -1 1.9 2.5;brow|ink|s2.4|M -10 -8 Q -7 -12 -4 -9;mouth|ink|s2.6|M -5 6 Q -3 9 1 8;still|white|s2.4|M 12 -7 L 14 -5 M 12 5 L 14 3',
    待机4: 'still|ink|s2.4|E -6 -3 4.5 3.8;still|ink|s2.4|E 6 -3 4.5 3.8;still|ink|s2.4|M -1.5 -3 Q 0 -4 1.5 -3;eye|ink|s2.4|M -8 -4 Q -6 -1 -4 -4 M 4 -4 Q 6 -1 8 -4;mouth|ink|fill|E 0 7 4.5 6;mouth|F69D91|fill|E 0 10 2.7 1.6',
    待机5: 'still|ink|s2.4|E -6 0 4.5 4;still|ink|s2.4|E 6 0 4.5 4;still|ink|s2.4|M -1.5 0 Q 0 -1 1.5 0;eye|ink|s2.4|M -8 1 Q -6 -3 -4 1 M 4 1 Q 6 -3 8 1;mouth|ink|s2.6|M -4 7 Q -1 10 2 7 Q 5 5 5 8;rise|white|s2.4|M 3 -8 L 3 -13 L 8 -11;rise|white|fill|E 1 -8 2.7 2;cheek|F69D91|s2.4|M -11 5 L -9 6 M 9 6 L 11 5',
    犯困1: 'still|ink|s2.4|E -6 0 4.5 3.8;still|ink|s2.4|E 6 0 4.5 3.8;still|ink|s2.4|M -1.5 0 Q 0 -1 1.5 0;eye|ink|s2.6|M -10 -1 L -2 -1 M 2 -1 L 10 -1;pupil|ink|fill|E -6 1 1.9 1.7;pupil|ink|fill|E 6 1 1.9 1.7;mouth|ink|s2.4|M -3 8 Q 0 7 3 8;brow|ink|s2.4|M -9 -7 L -4 -6 M 4 -6 L 9 -7',
    睡着1: 'still|ink|s2.4|E -6 2 4.5 3.5;still|ink|s2.4|E 6 2 4.5 3.5;still|ink|s2.4|M -1.5 2 Q 0 1 1.5 2;eye|ink|s2.4|M -8 1 Q -6 4 -4 1 M 4 1 Q 6 4 8 1;mouth|ink|s2.4|M -3 9 Q 0 11 3 9;rise|white|s2.4|M 1 -12 L 7 -12 L 1 -6 L 7 -6;cheek|F69D91|s2.4|M -11 7 L -9 7 M 9 7 L 11 7'
  },
  antigravity: {
    离线1: 'eye|ink|s2.8|M -9.2 -1 L -3.2 -1;eye|ink|s2.8|M 3.2 -1 L 9.2 -1;mouth|ink|s2.6|M -3 5.2 L 3 5.2;still|white|s2.5|M 8 -10.2 L 11.4 -6.8;still|white|s2.5|M 11.4 -10.2 L 8 -6.8',
    用完1: 'eye|ink|s2.8|M -8.6 -4.6 L -3.4 0.6;eye|ink|s2.8|M -3.4 -4.6 L -8.6 0.6;eye|ink|s2.8|M 3.4 -4.6 L 8.6 0.6;eye|ink|s2.8|M 8.6 -4.6 L 3.4 0.6;mouth|ink|s2.6|M -4.2 5.6 Q -2.1 3.4 0 5.6 Q 2.1 7.8 4.2 5.6;drop|80D8FF|fill|M 11.2 -9.5 Q 13.4 -6.2 11.2 -5.2 Q 9 -6.2 11.2 -9.5 Z',
    用完2: 'eye|ink|s2.8|E -5.8 -1 3.2 3.2;eye|ink|s2.8|E 5.8 -1 3.2 3.2;brow|ink|s2.5|M -9.2 -5.4 L -3.6 -7.2;brow|ink|s2.5|M 9.2 -5.4 L 3.6 -7.2;mouth|ink|fill|E 0 6.5 3.6 2.6;rise|white|fill|M 9.5 -6.5 Q 11.5 -10.5 9.5 -12.5 Q 7.5 -10.5 9.5 -6.5 Z',
    撞1: 'eye|ink|s2.9|M -8.2 -2.6 L -3.4 0.2 L -8.2 3;eye|ink|s2.9|M 8.6 -2.6 L 3.8 0.2 L 8.6 3;mouth|ink|s2.6|M -3.6 7.4 Q 0 4.4 3.6 7.4;burst|FFE082|s2.6|M -9.2 -6.8 L -11.8 -9.4;burst|FFE082|s2.6|M -6.2 -9.4 L -7.4 -13;burst|FFE082|s2.6|M -11.4 -3.2 L -14.2 -4',
    撞2: 'eye|ink|fill|E -5.6 0.6 3.5 4.2;pupil|white|fill|E -5.2 -0.6 1.2 1.2;eye|ink|fill|E 6 1.2 2.2 2.4;pupil|white|fill|E 6.2 0.6 0.8 0.8;mouth|ink|s2.6|M -3.5 7.4 Q -1 9.6 1.5 7.4 Q 3.2 6.2 4.5 7.8;float|FFE082|s2.5|E 0 -10.6 6.2 2.2',
    拖1: 'eye|ink|fill|E -5.8 -0.8 3.2 4.4;eye|ink|fill|E 5.8 -0.8 3.2 4.4;pupil|white|fill|E -5.8 -3.4 1.4 1.4;pupil|white|fill|E 5.8 -3.4 1.4 1.4;brow|ink|s2.5|M -8.8 -7.8 Q -5.8 -10.2 -3 -8;brow|ink|s2.5|M 3 -8 Q 5.8 -10.2 8.8 -7.8;mouth|ink|fill|E 0 6.8 2.4 3',
    等你定1: 'eye|ink|fill|E -7.4 0.5 3 3.9;eye|ink|fill|E 2.6 0.5 3 3.9;pupil|white|fill|E -6.6 -0.8 1.2 1.4;pupil|white|fill|E 3.4 -0.8 1.2 1.4;mouth|ink|s2.5|M -4.8 7.2 Q -2.4 8.8 0 7.2;float|FFE082|s2.6|M 7.4 -8.2 C 7.4 -10.8 11.4 -10.8 11.4 -8 C 11.4 -6.2 9.4 -6 9.4 -4;float|FFE082|fill|E 9.4 -1.4 1.3 1.3',
    等你定2: 'eye|ink|fill|E -5.6 2 3 3.7;eye|ink|fill|E 5.6 2 3 3.7;pupil|white|fill|E -5.6 0.2 1.3 1.3;pupil|white|fill|E 5.6 0.2 1.3 1.3;mouth|ink|s2.5|M -2.4 8.4 Q 0 9.6 2.4 8.4;float|white|fill|E -5.2 -9.4 1.6 1.6;float|white|fill|E 0 -9.4 1.6 1.6;float|white|fill|E 5.2 -9.4 1.6 1.6',
    做完1: 'eye|ink|s2.9|M -9.2 -0.6 Q -5.8 -5.4 -2.4 -0.6;eye|ink|s2.9|M 2.4 -0.6 Q 5.8 -5.4 9.2 -0.6;mouth|ink|fill|M -5 3.6 Q 0 10.6 5 3.6 Z;cheek|FF9EAB|fill|E -10.2 3.2 2.2 1.3;cheek|FF9EAB|fill|E 10.2 3.2 2.2 1.3;burst|FFE082|fill|E -9.5 -9 1.6 1.6;burst|FFE082|fill|E 9.5 -9 1.6 1.6;burst|white|fill|E 0 -11.4 1.5 1.5',
    做完2: 'eye|ink|fill|E -5.8 -0.8 3.2 4.1;pupil|white|fill|E -5 -2.1 1.4 1.5;eye|ink|s2.9|M 9 -3.2 L 3.4 -0.6 L 9 2;mouth|ink|s2.6|M -4.2 5.4 Q -2 7.8 0 6 Q 2 7.8 4.2 5.4;cheek|FF9EAB|fill|E -10.2 3.6 2.1 1.3;cheek|FF9EAB|fill|E 10.2 3.6 2.1 1.3;burst|FFE082|s2.6|M -2 -10.2 L 0.2 -8 L 4.4 -12.4',
    说话1: 'eye|ink|fill|E -5.8 -2 3.1 4;eye|ink|fill|E 5.8 -2 3.1 4;pupil|white|fill|E -5 -3.2 1.3 1.5;pupil|white|fill|E 6.6 -3.2 1.3 1.5;brow|ink|s2.5|M -8.6 -8 Q -5.8 -9.6 -3.2 -8;brow|ink|s2.5|M 3.2 -8 Q 5.8 -9.6 8.6 -8;mouth|ink|fill|E 0 6.2 3.4 3.2',
    说话2: 'eye|ink|s2.8|M -9 -2 Q -5.8 -5.8 -2.6 -2;eye|ink|s2.8|M 2.6 -2 Q 5.8 -5.8 9 -2;mouth|ink|fill|M -4.8 3.4 Q 0 11 4.8 3.4 Z;cheek|FF9EAB|fill|E -10.2 2.6 2.1 1.3;cheek|FF9EAB|fill|E 10.2 2.6 2.1 1.3;rise|white|s2.5|M 9.6 -8.4 Q 12 -6.2 9.6 -4',
    倾听1: 'eye|ink|fill|E -6.2 -1.2 3.3 4.3;eye|ink|fill|E 4.6 -1.2 3.3 4.3;pupil|white|fill|E -5.2 -2.4 1.4 1.6;pupil|white|fill|E 5.6 -2.4 1.4 1.6;mouth|ink|s2.5|M -2.8 6 Q -0.8 7.6 1.2 6;float|white|s2.5|M 10.2 -4 Q 12.2 -1.2 10.2 1.6;float|white|s2.5|M 12.8 -5.8 Q 15 -1.2 12.8 3.4',
    干活1: 'eye|ink|fill|E -5.6 -0.2 3 3.7;eye|ink|fill|E 5.6 -0.2 3 3.7;pupil|white|fill|E -4.8 -1 1.1 1.2;pupil|white|fill|E 6.4 -1 1.1 1.2;brow|ink|s2.8|M -9.2 -6.2 L -2.6 -3.8;brow|ink|s2.8|M 9.2 -6.2 L 2.6 -3.8;mouth|ink|s2.6|M -3.2 6.8 Q 0 5.4 3.2 6.8',
    干活2: 'eye|ink|fill|E -5.6 2 3 3.8;eye|ink|fill|E 5.6 2 3 3.8;pupil|white|fill|E -5.2 0.8 1.3 1.4;pupil|white|fill|E 6 0.8 1.3 1.4;mouth|ink|s2.5|M -3.4 8.2 Q 0 10.6 3.4 8.2;float|FFE082|fill|E 0 -10.2 3.4 3.4;float|white|s2.5|M -1.8 -5.8 L 1.8 -5.8',
    干活3: 'eye|ink|fill|E -5.8 0.4 3.2 2.4;eye|ink|fill|E 5.8 0.4 3.2 2.4;pupil|white|fill|E -4.6 0.6 1 1;pupil|white|fill|E 7 0.6 1 1;brow|ink|s2.7|M -9.2 -4.2 L -2.8 -3;brow|ink|s2.7|M 9.2 -4.2 L 2.8 -3;mouth|ink|s2.5|M -3 6.8 Q 0 6.8 3.2 5.4;drop|80D8FF|fill|M 11.4 -9.2 Q 13.4 -6.2 11.4 -5.2 Q 9.4 -6.2 11.4 -9.2 Z',
    低额度1: 'eye|ink|fill|E -5.8 -0.2 3 3.7;eye|ink|fill|E 5.8 -0.2 3 3.7;pupil|white|fill|E -5.4 -1.4 1.3 1.4;pupil|white|fill|E 6.2 -1.4 1.3 1.4;brow|ink|s2.6|M -9.2 -4.8 L -3.2 -7.4;brow|ink|s2.6|M 9.2 -4.8 L 3.2 -7.4;mouth|ink|s2.6|M -3.6 7.4 Q 0 4.6 3.6 7.4;drop|80D8FF|fill|M -11.4 -9.2 Q -13.4 -6.2 -11.4 -5.2 Q -9.4 -6.2 -11.4 -9.2 Z',
    待机1: 'eye|ink|fill|E -5.8 -1.4 3.1 4.1;eye|ink|fill|E 5.8 -1.4 3.1 4.1;pupil|white|fill|E -5 -2.6 1.3 1.5;pupil|white|fill|E 6.6 -2.6 1.3 1.5;brow|ink|s2.5|M -8.6 -7.4 Q -5.8 -9 -3.2 -7.4;brow|ink|s2.5|M 3.2 -7.4 Q 5.8 -9 8.6 -7.4;mouth|ink|s2.5|M -3.6 5.4 Q -1.8 7.4 0 5.8 Q 1.8 7.4 3.6 5.4',
    待机2: 'eye|ink|fill|E -5.8 -0.6 2.8 3.2;eye|ink|fill|E 5.8 -0.6 2.8 3.2;pupil|white|fill|E -5.8 -1.2 1 1;pupil|white|fill|E 5.8 -1.2 1 1;mouth|ink|s2.5|M -2 6.4 Q 0 6.8 2 6.4;float|white|s2.4|E 9.2 -9 2 2',
    待机3: 'eye|ink|fill|E -3.8 -1.2 3.1 4.1;eye|ink|fill|E 7.4 -1.2 3.1 4.1;pupil|white|fill|E -2.4 -2.2 1.3 1.4;pupil|white|fill|E 8.8 -2.2 1.3 1.4;brow|ink|s2.5|M -6.6 -7.6 Q -3.8 -9.6 -1.2 -7.6;brow|ink|s2.5|M 4.8 -7 Q 7.4 -8.2 10.2 -7;mouth|ink|s2.5|M -1.2 5.8 Q 1.6 7.4 4.2 5.4',
    待机4: 'eye|ink|s2.8|M -9.2 -2.6 Q -5.8 -5.4 -2.6 -2;eye|ink|s2.8|M 2.6 -2 Q 5.8 -5.4 9.2 -2.6;brow|ink|s2.5|M -8.8 -7.4 Q -5.8 -9.4 -3.2 -7.8;brow|ink|s2.5|M 3.2 -7.8 Q 5.8 -9.4 8.8 -7.4;mouth|ink|fill|E 0 5.4 3.4 4.6;drop|80D8FF|fill|E 10.2 -0.6 1.5 1.5',
    待机5: 'eye|ink|s2.8|M -9.2 -0.6 Q -6.2 -4.2 -3.2 -0.6;eye|ink|s2.8|M 1.6 -0.6 Q 4.6 -4.2 7.6 -0.6;mouth|ink|fill|E -0.8 5.8 2 2;cheek|FF9EAB|fill|E -9.8 3.2 2 1.2;cheek|FF9EAB|fill|E 8.2 3.2 2 1.2;rise|FFE082|fill|E 7.8 -5.2 1.8 1.4;rise|FFE082|s2.5|M 9.2 -5.2 L 9.2 -10.8 L 12 -9.4',
    犯困1: 'eye|ink|fill|M -9 -1.6 L -2.6 -1.6 Q -2.6 2.8 -5.8 2.8 Q -9 2.8 -9 -1.6 Z;eye|ink|fill|M 2.6 -1.6 L 9 -1.6 Q 9 2.8 5.8 2.8 Q 2.6 2.8 2.6 -1.6 Z;pupil|white|fill|E -5.8 0.4 1 1;pupil|white|fill|E 5.8 0.4 1 1;brow|ink|s2.5|M -9 -5.4 Q -5.8 -4.4 -2.8 -5.6;brow|ink|s2.5|M 2.8 -5.6 Q 5.8 -4.4 9 -5.4;mouth|ink|fill|E 0 7.2 2.2 1.8',
    睡着1: 'eye|ink|s2.8|M -9.2 0.2 Q -6.2 3.4 -3.2 0.2;eye|ink|s2.8|M 1.6 0.2 Q 4.6 3.4 7.6 0.2;mouth|ink|s2.5|M -2.8 6.8 Q -0.8 8.2 1.2 6.8;float|80D8FF|fill|E 2.6 7.8 2.2 2.2;rise|white|s2.5|M 6.4 -10.4 L 10.8 -10.4 L 6.4 -5.8 L 10.8 -5.8'
  }
};

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n };
// 软件里的状态 → 画稿里的表情；同一状态有几张时按 key 固定挑一张，不会一刷新就变脸
const MOODS = {
  idle: ['待机1', '待机2', '待机3', '待机5'], think: ['干活1', '干活2', '干活3'], write: ['说话1', '说话2'], listen: ['倾听1'],
  wait: ['等你定1', '等你定2'], done: ['做完1', '做完2'], error: ['撞1'], low: ['低额度1'], out: ['用完1', '用完2'],
  sleep: ['睡着1'], sleepy: ['犯困1'], off: ['离线1']
};
const cache = new Map();
function parse(provider, name) {
  const id = provider + name;
  if (!cache.has(id)) cache.set(id, (ART[provider]?.[name] || '').split(';').filter(Boolean).map(row => {
    const [part, color, draw, d] = row.split('|'), e = /^E (\S+) (\S+) (\S+) (\S+)/.exec(d);
    const paint = color === 'ink' ? 'var(--ink)' : color === 'white' ? '#fff' : '#' + color;
    return { part, tag: e ? 'ellipse' : 'path', attrs: { class: 'f-' + part, ...(draw === 'fill' ? { fill: paint } : { fill: 'none', stroke: paint, 'stroke-width': draw.slice(1), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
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
// 换表情只换里面的线条，外面的水滴不重画
export function setMood(box, provider, mood, key = '') {
  const name = pick(MOODS[mood] || MOODS.idle, key + mood);
  if (box.mood === name) return;
  box.mood = name;
  box.querySelector('.f-draw').replaceChildren(...parse(provider, name).map(p => svg(p.tag, p.attrs)));
}
