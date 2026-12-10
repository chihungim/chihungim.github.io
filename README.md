# chihungim.github.io

chihungim의 GitHub Pages 저장소입니다.

## 프로젝트

### [OW 팀 조합 시뮬레이터: 임베딩 승률 모델](https://chihungim.github.io/ow-team-builder/)
넥슨 오버워치 [팀 조합 시뮬레이터](https://overwatch.nexon.com/hero/team-builder)의 예상 승률 공식을 역분석해서, 개인 승률이 이중으로 반영되는 버그를 고친 승률 모델입니다.

- [팀 조합 시뮬레이터](https://chihungim.github.io/ow-team-builder/): 오버워치 픽창처럼 영웅을 골라 예상 승률, 상성, 교체·밴 추천을 봅니다.
- [영웅 상성표](https://chihungim.github.io/ow-team-builder/counters.html): 나무위키 상성 판정과 사용자 피드백을 합친 상성표입니다.
- [데이터 갱신 안내](https://chihungim.github.io/ow-team-builder/update.html): 넥슨 페이지에서 북마클릿으로 데이터를 내보내는 방법입니다.
- 피드백: 사이트의 "피드백" 버튼으로 [이슈](https://github.com/chihungim/chihungim.github.io/issues)에 자유롭게 남기면, 읽고 상성 가중치에 반영합니다.

자세한 구조, 모델, 검증 결과, 한계는 [`ow-team-builder/README.md`](ow-team-builder/README.md)에 있습니다.

## 브랜치

| 브랜치 | 내용 |
|---|---|
| `master` (기본) | 모든 소스, 빌드 도구, 배포 워크플로. **지우면 안 됩니다.** |
| `gh-pages` | 사이트에 실제로 뜨는 배포 결과물. Actions가 자동으로 갱신합니다. |

`master`에 `ow-team-builder/**`가 푸시되면 `.github/workflows/ow-team-builder.yml`이 빌드해서 `gh-pages`에 배포합니다.

## 그 밖의 파일
루트의 Jekyll 파일(`_config.yml`, `_pages/`, `_layouts/` 등)은 [al-folio](https://github.com/alshedivat/al-folio) 테마 템플릿입니다(MIT, `LICENSE` 참고). 아직 개인 홈페이지로 꾸미지 않은 상태입니다. 템플릿 배포 워크플로(`deploy.yml`)는 `ow-team-builder` 변경에는 돌지 않도록 막아 두었습니다.
