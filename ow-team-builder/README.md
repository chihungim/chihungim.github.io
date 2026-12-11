# OW 팀 조합 시뮬레이터: 임베딩 승률 모델

**페이지:** https://chihungim.github.io/ow-team-builder/

넥슨 [팀 조합 시뮬레이터](https://overwatch.nexon.com/hero/team-builder)의 예상 승률 공식을 역분석했습니다.
그 공식에 있는 **개인 승률 이중 반영 버그**를 고친 승률 모델입니다.
예를 들어 넥슨 사이트에서는 개인 승률이 낮은 캐서디를 어떤 조합에 넣어도 예상 승률이 떨어집니다.

## 구조
```
ow-team-builder/
├─ index.html, app.js, style.css    정적 웹앱 (학습된 JSON만 읽음)
├─ counters.html                    영웅별 유리/불리 + 역할별로 잘라 보는 상성표 + 상황표 (피드백 링크)
├─ expert-counters.json             상성 사전: 기본값 + 상황별 값 + 상황표 사본 (자동 생성)
├─ namu-export.js                   나무위키 상성 내보내기 북마클릿 본체
├─ model.js                          학습 라이브러리 (브라우저/Node 공용, 의존성 없음)
├─ ow-teambuilder-embed.user.js      넥슨 사이트 위에 패널을 띄우는 유저스크립트 (빌드 산출물)
├─ data/                             meta.json, tier-<t>.json (학습 결과)
└─ _tools/                           Jekyll이 무시하는 빌드 도구
   ├─ build-core.js                  Labs API → 학습 → JSON (브라우저/Node 공용)
   ├─ build-data.mjs                 Node CLI: data/*.json 생성
   ├─ refresh.mjs                    --from <내보낸 파일> → data/ 교체 + commit + push
   ├─ build-userscript.mjs           → ow-teambuilder-embed.user.js, export.js(북마클릿용)
   ├─ export-ui.js                   북마클릿 진행 표시 + 다운로드
   ├─ build-counters.mjs             counters/*.json → expert-counters.json
   ├─ refresh-namu.mjs               --latest/--from → counters/namu.json 교체 + 새 상황 후보 출력 + commit + push
   ├─ conditions.mjs, conditions-lib.mjs   상황표 편집 CLI / 별칭 매칭
   ├─ feedback-inbox.mjs             열린 피드백 이슈 읽기
   ├─ counters/namu.json             나무위키 판정 (기본 행렬 m + 조건별 판정 c)
   ├─ counters/feedback.json         피드백 원장
   ├─ counters/conditions.json       상황표
   ├─ overlay.js, userscript-header.txt
```

## 데이터 갱신 (중요)
넥슨 API는 **브라우저 밖에서 오는 요청을 403으로 막습니다**. GitHub Actions 러너(해외 IP)와 한국 IP PC의 Node 모두 403이었습니다.
넥슨 팀 빌더 페이지 안에서 호출할 때만 응답하므로, 학습은 그 페이지에서 유저스크립트로 합니다. 차단을 우회(브라우저 위장 등)하지는 않습니다.

1. https://chihungim.github.io/ow-team-builder/update.html 의 **OW 데이터 내보내기** 버튼을 즐겨찾기 막대로 끌어다 놓습니다(북마클릿, 확장 프로그램 불필요). Tampermonkey 유저스크립트 패널의 [데이터 내보내기]도 같은 기능입니다.
2. https://overwatch.nexon.com/hero/team-builder 를 열고 그 즐겨찾기를 누릅니다. 전 등급과 전장 31개를 학습하며 약 30초 걸리고, `ow-team-builder-data-YYYY-MM-DD.json`이 내려받아집니다.
3. 저장소에서 아래 명령을 실행합니다.
   ```bash
   node ow-team-builder/_tools/refresh.mjs --latest     # 또는 --from <파일>
   ```
   `data/`를 교체하고 커밋·푸시합니다. 그러면 Actions가 배포합니다.

GitHub Actions로 완전 자동화하지 않는 이유: 넥슨 API가 브라우저 밖의 요청을 막기 때문입니다. 자동화하려면 브라우저인 척해야 하는데, 이는 차단을 우회하는 일이라 하지 않습니다.

데이터가 7일 넘게 지나면 페이지 하단에 경고가 뜹니다.

## 로컬 실행
```bash
node ow-team-builder/_tools/build-data.mjs --tiers 0 --no-maps   # 빌드만
node ow-team-builder/_tools/build-userscript.mjs
python -m http.server -d ow-team-builder 8000
```

## 상성 사전과 피드백
- `counters.html`: 위쪽은 영웅 하나의 유리/불리 목록입니다. 아래쪽 상성표는 행·열을 역할(돌격/공격/지원/전체)로 잘라 보고, 숫자는 ±2.5%p 이상만 표시하며, 마우스를 올리면 행·열 영웅이 강조됩니다. 맨 아래 **상황표**에서 어떤 상황이 있고 각 상황에 상성이 몇 쌍 있는지 봅니다(`counters.html#conditions`).
- `expert-counters.json`: 앱이 쓰는 상성 사전입니다. `_tools/build-counters.mjs`가 아래 세 파일을 합쳐 자동으로 생성합니다. 배포 워크플로도 매번 다시 만들기 때문에, 세 파일만 고쳐서 푸시해도 사이트에 반영됩니다.
  - `_tools/counters/namu.json`: 나무위키 각 영웅 문서 상성 항목의 판정입니다. `m`은 양쪽 문서 평균 행렬(기본값), `c`는 괄호 조건이 붙은 판정 `[i, j, 단계, 조건 라벨]`입니다. 판정 라벨과 짧은 조건 라벨만 쓰고 본문은 넣지 않았습니다.
  - `_tools/counters/feedback.json`: 반영된 피드백 원장입니다.
  - `_tools/counters/conditions.json`: **상황표**입니다(아래).
- 나무위키 갱신: `update.html`의 "나무위키 상성 내보내기" 북마클릿을 namu.wiki에서 실행(약 4분) → `node ow-team-builder/_tools/refresh-namu.mjs --latest`. 피드백 원장과 상황표는 유지되어 다시 합쳐집니다.
- 합치는 규칙: 단계 −3..+3을 1단계 1.5%p로 환산합니다. 저장소 주인 의견은 나무위키를 덮어쓰고, 다른 피드백은 1건당 나무위키의 2배 무게로 평균합니다. 2.5단계 이상은 하드 카운터(⚠)로 표시합니다. 한 쌍은 최대 ±3단계(±4.5%p)입니다.

### 상황별 상성
나무위키 판정에는 "라마트라 - 유리 (팀파이트) 약간 불리 (1대1)"처럼 조건이 붙은 것이 있습니다. 피드백에도 "창을 맞히면 괜찮다" 같은 조건부 의견이 옵니다. 이것을 상황별로 나눠 씁니다.
- **기본값**(상황을 안 고름): 지금까지처럼 그 쌍의 모든 판정을 평균합니다. 상황을 안 고른 화면은 예전과 같습니다.
- **상황별 값**: 나무위키 괄호 조건과 `cond`가 붙은 피드백을 같은 규칙으로 합친 뒤, 기본값에서 그쪽으로 **50%만** 옮깁니다(`기본 + 0.5 × (조건 판정 − 기본)`). 넥슨 데이터로 검증할 수 없는 값이라 보수적으로 넣습니다. 저장소 주인 피드백이 있는 상황은 그 값을 그대로 씁니다.
- 화면: 상황은 **태그**로 여러 개 켭니다. 첫 줄은 경기 상황, 둘째 줄은 특전·스킬입니다. 태그 옆 숫자는 지금 라인업 맞대결(상성표 페이지에선 지금 영웅의 상성) 중 그 상황 값이 있는 쌍 수이고, 0인 태그는 흐리게 보입니다(켜도 변화 없음). 특전·스킬은 숫자 큰 순으로 10개까지 보이고 나머지는 "+n개 더"로 펼칩니다. 아무 태그도 안 켜면 기본값(평균)입니다. 팀 빌더는 라인업 아래에 경기 상황(1대1, 한타, 운영 …) 태그와, 라인업에 들어간 영웅의 특전·스킬(오리사 보호 방벽 특전, 바스티온 강습 모드 …) 태그가 나옵니다. 상성표 페이지는 경기 상황 태그와 접을 수 있는 영웅 특전·스킬 태그 목록이 있고, 상황표의 행을 눌러도 켜고 끕니다. 한 쌍에 대해: 켠 특전·스킬 중 그 쌍에 값이 있는 것들의 평균이 우선이고, 없으면 켠 경기 상황 중 값이 있는 것들의 평균, 그것도 없으면 기본값입니다. 팀 빌더 상성표의 ◆, 상성표 페이지의 초록 테두리는 상황 값이 쓰인 칸입니다. "✕ 평균으로"는 모든 태그를 끕니다. 선택은 URL(`c=상황,상황…`, `k=특전…`)에 남아 링크로 공유됩니다.

### 상황표 (`_tools/counters/conditions.json`)
상황표는 코드가 아니라 이 파일에 있습니다. build-counters와 사이트(expert-counters.json의 `conditions`로 복사됨)가 모두 이 파일을 읽으므로, 항목을 추가하면 코드 수정 없이 반영됩니다.
- 항목: `id`, `name`(표시 이름), `kind`, `hero`(특전·스킬만), `desc`(설명), `aliases`(나무위키·피드백에서 같은 뜻으로 쓰는 표현), `match`(선택, 정규식), `added`(추가 날짜), `source`(출처), `oldIds`(합치거나 이름을 바꾸기 전 id).
- `kind`: `situation`(경기 상황: 1대1, 한타, 운영, 공격 측, 수비 측, 근거리, 원거리, 궁극기 대결), `perk`(개별 특전: 영웅별), `skill`(영웅 스킬·형태: 바스티온 강습 모드, 라마트라 네메시스 형태, 메르시 발키리, 겐지 용검, 자리야 고에너지), `base`(평상시·수색 모드·옴닉 형태처럼 기본 상태를 뜻하는 표현. 기본값에만 들어감).
- 별칭은 띄어쓰기, 전각 문자, 끝의 "시"를 무시하고 비교합니다("공격 시" = "공격"). 특전·스킬은 그 영웅이 낀 쌍에서만 매칭됩니다.

### 상황표 갱신 방법
1. **나무위키에서 새 조건이 나올 때**: `refresh-namu.mjs`가 끝에 상황표의 별칭에 매칭되지 않은 괄호 조건을 빈도순으로 출력합니다(2회 이상은 "새 상황 후보"). 언제든 `node ow-team-builder/_tools/conditions.mjs candidates`로 다시 볼 수 있습니다. 승인 전에는 그 조건의 판정이 기본값(평균)에만 들어갑니다.
2. **승인하면** 아래 중 하나를 실행하고 커밋·푸시합니다(expert-counters.json은 자동으로 다시 만들어짐).
   ```bash
   node ow-team-builder/_tools/conditions.mjs alias macro "운영 및 팀파이트"            # 기존 상황의 별칭으로
   node ow-team-builder/_tools/conditions.mjs add poke --name "포킹" --desc "멀리서 견제" --alias "견제,포킹"   # 새 경기 상황
   node ow-team-builder/_tools/conditions.mjs add juno.hyper-ring --kind skill --hero juno --name "주노: 하이퍼 링" --alias "하이퍼 링 사용"   # 영웅 스킬
   node ow-team-builder/_tools/conditions.mjs list                                       # 목록과 상성 쌍 수
   ```
3. **이름 바꾸기·합치기**: id가 깨지지 않게 전용 명령을 씁니다.
   - `conditions.mjs rename <id> --name "새 이름"`: 옛 이름은 별칭으로 남습니다. `--id <새 id>`를 주면 옛 id가 `oldIds`에 남아, 피드백 원장의 `cond: "옛 id"`가 그대로 새 상황으로 연결됩니다.
   - `conditions.mjs merge <없앨 id> <남길 id>`: 없앨 상황의 이름·별칭은 남길 상황의 별칭으로, id는 `oldIds`로 옮깁니다.
   - 상황을 지우는 명령은 없습니다. 쓰지 않으려면 다른 상황에 합칩니다.
4. **피드백에서 새 조건이 나올 때**: 아래 "피드백 받기" 참고.

### 피드백 받기
- 사이트의 "피드백" 버튼이나 상성표 칸·✎를 누르면 평문 이슈 양식(`.github/ISSUE_TEMPLATE/feedback.yml`, 라벨 `feedback`)이 열립니다. 채팅하듯 자유롭게 쓰면 되고, 보고 있던 화면은 자동으로 채워집니다.
- 반영: `node ow-team-builder/_tools/feedback-inbox.mjs`로 열린 의견을 읽습니다(끝에 상황표 id 목록이 같이 나옴). 의견을 해석해 `_tools/counters/feedback.json`에 `{a, b, lv, issue, src}` 항목을 추가하고, `build-counters.mjs`를 실행한 뒤 이슈에 바꾼 내용을 답하고 닫습니다. (Claude에게 "피드백 반영해"라고 하면 이 과정을 대신 합니다.)
  - 조건이 붙은 의견("1대1이면", "보호 방벽 특전이면")은 상황표의 id를 `cond`에 넣습니다. 그 상황 값에만 들어갑니다.
  - 상황표에 없는 조건("창을 맞히면")이면 원문을 `condRaw`에 넣고, 저장소 주인에게 새 상황 추가나 기존 상황의 별칭 추가를 제안합니다. 승인 전에는 그 의견이 기본값(평균)에만 반영되고, `build-counters`가 "상황표에 없는 조건이 붙은 피드백"으로 계속 보여 줍니다. 승인해서 `conditions.mjs add/alias`를 하면 원장을 고치지 않아도 그 상황으로 옮겨 갑니다.
- 저장소 Settings → General → Features → **Issues**가 켜져 있어야 합니다.
- 반영은 자동이 아니라 사람이 확인하고 합니다. Actions에서 AI로 자동 반영하면 API 비용이 들고, 누구나 쓸 수 있는 이슈 내용이 그대로 가중치를 바꿀 수 있기 때문입니다. 피드백이 많아지면 주인이 승인 라벨을 붙인 이슈만 처리하는 자동화를 검토합니다.
- 운영 원칙: 신뢰할 수 있는 사용자 의견을 가장 중요하게 봅니다. 다만 의견 하나로 결과가 과하게 흔들리는지는 반영할 때마다 확인합니다(한 쌍 최대 ±4.5%p, 모든 변경은 git 기록으로 되돌릴 수 있음).

## 넥슨 원식 (`app-assets/hcbVQ783.js`의 `ri()`)
```
Z(i,j)  = 쌍승률(i,j) − 50          (w<200 이면 (w·Z + 200·prior)/(w+200), prior = 전체 등급 값 또는 0)
counter = mean Z₂(우리 a, 상대 b)
synergy = mean Z₁(우리 쌍) − mean Z₁(상대 쌍)
map     = Σ우리(전장 WR − 전체 WR) − Σ상대(…)     (nEff ≥ 30)
rate    = clamp(sigmoid((counter+synergy+map)/25 × (0.45 + 0.55×배치수/10)), 10%, 90%)
```
API: `overwatch-api.nexon.com` `/Labs/{seasons,heroes,pairs,combos}`, `/Hero/meta`, `/HeroRate/filters`. 지난 시즌은 `&season=<hex>`로 조회합니다.

## 버그
`쌍승률 − 50`에는 두 영웅의 개인 승률이 들어 있습니다.
시즌 5 실측에서 쌍 승률 분산의 91%(같은 팀)와 95%(맞대결)가 개인 강도로 설명됩니다. 진짜 상호작용은 표준편차 약 0.7~1%p입니다.

## 모델
- 개인 `logit = b_i`
- 같은 팀 `b_i + b_j + u_i·u_j`
- 맞대결 `b_i − b_j + p_i·q_j − p_j·q_i` (반대칭)
- 가중 이항 로그우도로 학습합니다(Adam, dim 16, L2 1e-6, 800 epoch).
- 상호작용은 **직전 시즌**으로 학습합니다. 강도 `b`는 이번 시즌 값을 직전 시즌 쪽으로 수축(K=1500)해서 씁니다.
- 상호작용은 픽률 가중 평균 0으로 **중심화**합니다. 중심화하지 않으면 영웅별 오프셋(강도와 상관 −0.54)이 팀 안에서 9번 더해집니다.
- 팀 예측은 `sigmoid(Σb차 + Σ시너지차 + Σ카운터 + 전장)`입니다. 빈 슬롯 = 평균 영웅.

## 검증
시즌 5로 학습해 시즌 6 쌍 결과를 예측했습니다. 게임당 로그손실을 개인 강도만 쓴 모델과 비교한 값이며, 단위는 1e-4 nats입니다.

| 방법 | Δ |
|---|---|
| 임베딩 (중심화, 채택) | −1.09 |
| 임베딩 (비중심) | −1.53 |
| 넥슨식 (지난 시즌 쌍 승률) | +6.49 |
| 넥슨식 + 개인 강도 | +22.5 |

캐서디 (무작위 조합 2,000개, 빈 공격 슬롯에 투입):

| | 넥슨 | 이 모델 |
|---|---|---|
| 승률이 오른 비율 | 2.9% | 23.8% |
| 평균 변화 | −1.06%p | −1.74%p |

캐서디는 이번 시즌 실제로 약한 영웅(46.8%)이라 평균적으로는 여전히 내려갑니다. 다만 이제 상대와 아군에 따라 결과가 달라집니다.

## 배포
- 소스는 `master` 브랜치(기본 브랜치)에 있습니다. `master`에 `ow-team-builder/**`가 푸시되면 `.github/workflows/ow-team-builder.yml`이 유저스크립트를 빌드합니다. 그다음 `_tools`를 뺀 결과물을 `gh-pages` 브랜치의 `ow-team-builder/`로 복사하고, CSS·JS 주소에 커밋 해시를 붙여 캐시를 무효화합니다.
- `gh-pages`는 배포 결과물만 담습니다. 소스와 빌드 도구(`_tools`)는 `master`에만 있으므로 `master`를 지우면 안 됩니다.
- 기존 al-folio 배포(`deploy.yml`)는 이 폴더 변경에는 돌지 않도록 `paths-ignore`를 걸어 두었습니다.

## 한계
- 공개 API에 5대5 경기 단위 데이터가 없습니다. 그래서 팀 단위 보정은 검증하지 못했습니다.
- 자동 갱신이 없습니다. 넥슨 API가 브라우저 밖의 요청을 막기 때문입니다. 갱신은 위의 수동 절차로 합니다.
- 모델 입력은 "누가 누구와 같은 팀이고 누구를 상대하는가"와 등급·전장뿐입니다. 조건이 붙은 상성은 상황표로 나눠 고를 수 있지만, 상황별 값은 나무위키·피드백 판정만으로 만들고 넥슨 데이터로 검증하지 못했습니다. 그래서 기본값에서 50%만 옮겨 반영합니다. 조건(전장 종류, 조합 성향)을 모델 피처로 넣는 것은 피드백이 모인 뒤 검토합니다.
- 상성 사전을 100%로 반영하면 맞대결 25쌍의 보정이 모두 더해져 80%대 같은 극단적인 승률이 나올 수 있습니다. 설정의 상성 사전 반영 비율로 줄일 수 있습니다.
- 신규 영웅은 데이터를 갱신하면 강도부터 반영됩니다. 시너지·카운터는 직전 시즌으로 학습하므로 다음 시즌까지 중립이고, 나무위키 상성도 문서가 정리될 때까지 비어 있습니다(피드백으로 먼저 채울 수 있음).

비공식 팬 프로젝트이며 넥슨·블리자드와 관계없습니다.
