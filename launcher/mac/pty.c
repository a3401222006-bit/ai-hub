// Mac 右侧栏终端的助手：和 launcher/pty.cs 说同一种话。
// 用法：pty <文件夹> <列 + 行×65536>；进来的帧 1 = 打字、2 = 改尺寸；出去的帧 4 = 输出、5 = 退出码
#include <poll.h>
#include <pwd.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <unistd.h>
#include <util.h>

static int all(int fd, void *at, size_t n, int out) {
  for (char *p = at; n;) {
    ssize_t k = out ? write(fd, p, n) : read(fd, p, n);
    if (k <= 0) return 0;
    p += k; n -= k;
  }
  return 1;
}
static void frame(uint8_t type, void *data, uint32_t n) {
  uint8_t head[5] = {type};
  memcpy(head + 1, &n, 4);
  if (!all(1, head, 5, 1) || !all(1, data, n, 1)) exit(1);
}
int main(int argc, char **argv) {
  if (argc != 3 || getuid() == 0) return 1;
  uint32_t size = strtoul(argv[2], 0, 10);
  struct winsize w = {.ws_col = size & 0xffff, .ws_row = size >> 16};
  struct passwd *me = getpwuid(getuid());
  const char *shell = me && *me->pw_shell ? me->pw_shell : "/bin/zsh", *name = strrchr(shell, '/');
  int tty;
  pid_t pid = forkpty(&tty, 0, 0, &w);
  if (pid < 0) return 1;
  if (!pid) {
    if (chdir(argv[1])) _exit(1);
    for (int s = 1; s < 32; s++) signal(s, SIG_DFL); // 上级可能忽略了 Ctrl+C
    setenv("TERM", "xterm-256color", 1); setenv("SHELL", shell, 1);
    setenv("LANG", "en_US.UTF-8", 0); // 从 Dock 打开时没有，中文会变问号
    char login[256];
    snprintf(login, sizeof login, "-%s", name ? name + 1 : shell);
    execl(shell, login, (char *)0);
    _exit(127);
  }
  signal(SIGPIPE, SIG_IGN);
  static char data[65536];
  struct pollfd fds[2] = {{0, POLLIN, 0}, {tty, POLLIN, 0}};
  for (;;) {
    if (poll(fds, 2, -1) < 0) continue;
    if (fds[1].revents) {
      ssize_t n = read(tty, data, 16384);
      if (n <= 0) break;
      frame(4, data, n);
    }
    if (fds[0].revents) {
      uint8_t head[5]; uint32_t n;
      // 总管没了：关掉终端，里面的程序会收到挂断信号
      if (!all(0, head, 5, 0) || (memcpy(&n, head + 1, 4), n > sizeof data) || !all(0, data, n, 0)) { close(tty); kill(-pid, SIGHUP); return 0; }
      if (head[0] == 1) { if (!all(tty, data, n, 1)) break; }
      else if (head[0] == 2 && n == 4) {
        memcpy(&size, data, 4);
        w.ws_col = size & 0xffff; w.ws_row = size >> 16;
        ioctl(tty, TIOCSWINSZ, &w);
      } else return 1;
    }
  }
  int s = 0;
  waitpid(pid, &s, 0);
  int32_t code = WIFEXITED(s) ? WEXITSTATUS(s) : 128 + WTERMSIG(s);
  frame(5, &code, 4);
}
