# AI Hub (AI 总管)

[简体中文](../../README.md) · [English](README.en.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · **한국어** · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português](README.pt-BR.md) · [Русский](README.ru.md)

AI Hub는 Claude Code, Codex (GPT), Antigravity (Gemini) 명령줄 도구를 한 창에 모아 놓았습니다. 한 질문에 대한 세 가지 답변을 비교하고, 할당량이 다 떨어지면 다른 AI로 전환하고, 잘못된 편집은 되돌릴 수 있습니다. 이미 가지고 있는 도구와 계정을 그대로 사용하며, 내 컴퓨터에서 실행되고 별도의 서버는 없습니다.

**[웹사이트](https://a3401222006-bit.github.io/ai-hub/en/)** · **[다운로드](https://github.com/a3401222006-bit/ai-hub/releases/latest)** · **[가이드](../GUIDE.en.md)**

![한 질문을 세 AI에 보내 답변을 나란히 둔 모습](compare.ko.jpg)

<sub>표시된 세션과 답변은 데모용 내용입니다.</sub>

## 할 수 있는 일

- **한곳에서 모두 보기**: 세 도구의 세션이 왼쪽 사이드바에 모여 있습니다. 검색하고, 고정하고, 이어서 진행할 수 있으며, 둘러보는 것만으로는 원래 세션 파일이 바뀌지 않습니다.
- **답변 비교**: 한 질문을 AI 두세 개에 보내 답변을 나란히 읽고, 그중 하나를 골라 이어서 대화할 수 있습니다.
- **작업 넘기기**: 한 AI의 할당량이 다 떨어지면 요약본을 다른 AI에 넘길 수 있습니다.
- **그룹 채팅과 작업 위임**: 한 세션에 여러 AI를 넣고 @로 특정 AI를 부를 수 있습니다. AI끼리 서로 작업을 위임하고 검토할 수도 있습니다.
- **확인하고 되돌리기**: 어떤 파일이 바뀌었고 어떤 테스트가 실행됐는지 볼 수 있습니다. 턴 전체를 되돌리거나 작은 구간별로 수락·거절할 수 있습니다(Git 필요).
- **상태판**: 누가 작업 중인지, 누가 나를 기다리고 있는지, 할당량이 얼마나 남았는지.
- **세 도구 외 추가 지원**: 설정에서 Grok, Qwen, Kimi, DeepSeek 등을 추가하거나, [ADDING-AI.md](../../ADDING-AI.md)를 AI에게 주어 대신 처리하게 할 수 있습니다.

예약 작업, 계획 모드, 터미널, 데스크톱 물방울, 다른 컴퓨터에 대해서는 [가이드](../GUIDE.en.md)에 나와 있습니다.

![상태판](board.ko.jpg)

## 설치

먼저 명령줄 도구를 하나 이상 설치하고 로그인하세요([방법](../GUIDE.en.md#the-three-command-line-tools)).

| 운영체제 | 방법 |
| --- | --- |
| Windows 11 (64-bit) | `win-x64.zip`을 [다운로드](https://github.com/a3401222006-bit/ai-hub/releases/latest)하고 폴더 전체를 계속 둘 위치에 압축 해제한 뒤 `AI 总管.exe`를 두 번 클릭합니다 |
| Linux (x64 / ARM64) | `tar.gz`를 [다운로드](https://github.com/a3401222006-bit/ai-hub/releases/latest)하고 `tar -xzf ai-hub-*.tar.gz -C ~`를 실행한 뒤 `~/ai-hub/ai-hub install`을 실행합니다 |
| Mac | 아직 설치 파일이 없습니다. 1~2분이면 [직접 빌드](../GUIDE.en.md#mac)할 수 있습니다 |

유료 코드 서명 인증서가 없어서 Windows에서 “Windows의 PC 보호” 화면이 표시됩니다. 여기서 다운로드했다면 “추가 정보” → “실행”을 클릭하세요. 그러고 싶지 않다면 [소스에서 직접 빌드](../GUIDE.en.md#run-from-source)하세요.

## 먼저 알아 둘 점

- 기본값에서는 AI가 파일을 수정하거나 명령을 실행하기 전에 먼저 물어봅니다. 모두 허용에서는 AI가 사용자 계정과 같은 권한을 갖습니다. **그룹 채팅은 예외입니다. 여기서는 AI가 묻지 않고 실행합니다.**
- 그룹 채팅, 답변 비교, 작업 넘기기는 참여하는 모든 AI에 같은 내용을 보내며, 각 AI가 자신의 할당량을 사용합니다.
- 이 프로그램은 개인 프로젝트이며 Anthropic, OpenAI, Google과는 무관합니다.

자세한 내용은 [가이드](../GUIDE.en.md#what-you-should-know)를 참고하세요.

## 개발

Node.js 24 이상만 있으면 되며 다른 의존성은 없습니다:

```
node --no-warnings server/main.mjs   # open http://127.0.0.1:4777
npm test
```

설계 문서는 [SPEC.md](../../SPEC.md)와 [UI-PLAN.md](../../UI-PLAN.md)(중국어)에 있습니다. 빌드와 패키징 방법은 [가이드](../GUIDE.en.md#run-from-source)를 참고하세요. 웹사이트는 `site/`에 있으며 `node site/build.mjs --serve`로 미리 볼 수 있습니다.

MIT 라이선스입니다. `launcher/webview2`는 Microsoft의 WebView2 구성 요소로 자체 라이선스를 따르며, `web/katex`는 [KaTeX](https://katex.org)(MIT)입니다.
