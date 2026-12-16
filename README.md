# 수업용 실시간 웹앱

- 교사 화면: /teacher  (PIN 입력 → 방 만들기 → QR/방 코드 띄움)
- 학생 화면: /?c=방코드 (QR로 접속)
- 수업 내용(칩 베팅 문항, 주제 카드, 질문 유형)은 content.js에서 수정
- 방은 12시간 뒤 자동 만료. 교사가 '수업 끝내기'를 누르면 사진까지 모두 삭제
- 수업 슬라이드는 slides/deck.html (교사 화면에서 S키 또는 「슬라이드 보기」). 정답이 들어 있어 교사 PIN으로만 열림(/slides?pin=). 슬라이드를 고치면 이 파일을 바꿔 넣고 다시 배포

## Cloudflare 버전 (이 브랜치)
Workers + Durable Objects. 방 1개가 Durable Object 1개이고, 방 정보와 사진을 Cloudflare 저장소에 저장하므로
서버가 잠들거나 재시작해도 칩·모둠·사진·발표 진행이 남아 있음.

### 로컬 실행
    npm install
    echo "TEACHER_PIN=원하는숫자" > .dev.vars     # 커밋 금지(.gitignore에 있음)
    npx wrangler dev                              # http://localhost:8787

### 배포
    npx wrangler login                            # Cloudflare 계정 로그인(처음 한 번)
    npx wrangler secret put TEACHER_PIN           # 교사 PIN 입력(화면에 안 보임)
    npx wrangler deploy                           # 주소: https://ai-class-app-cf.<계정>.workers.dev

- 자동 배포: Cloudflare Workers Builds가 이 브랜치(claude/read-and-start-ksbnkl)에 연결됨. 이 브랜치에 push하면 자동으로 `npx wrangler deploy`가 돌아감. main(Render판)은 클라우드플레어에 배포되지 않음
- TEACHER_PIN을 설정하지 않으면 방 만들기와 교사 입장이 모두 거절됨(기본 PIN 없음)
- 사진은 1장에 1.5MB까지(학생 화면이 1600px JPEG로 줄여서 보내므로 보통 0.5MB 이하)

### 파일
- src/worker.js: 주소 나누기(/api/create, /api/qr, /api/photo, /ws?c=방코드)
- src/room.js: 방(Durable Object). 저장, 방송, 만료
- src/logic.js: 점수 계산과 화면 상태 만들기(server.js에서 그대로 옮김)
- public/: 화면 파일

## 예전 방식 (Render/Node, main 브랜치)
지금 수업에서 쓰는 Render 앱(https://ai-class-app.onrender.com)은 main 브랜치의 server.js로 돌아감.
이 브랜치의 content.js는 ES 모듈로 바뀌어서 server.js로는 실행되지 않음. Node 버전은 main 브랜치에서 실행할 것.

    npm install
    TEACHER_PIN=원하는숫자 npm start      # 기본 PIN 1234, 포트 3000(PORT 환경변수)

- 데이터는 서버 메모리에만 있음. 재시작하면 사라짐

### Replit 배포
프로젝트 올리기 → Run 명령 `npm start` → Secrets에 TEACHER_PIN 추가 → Deploy
