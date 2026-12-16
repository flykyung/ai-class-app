# 수업용 실시간 웹앱

## 실행
    npm install
    TEACHER_PIN=원하는숫자 npm start      # 기본 PIN 1234, 포트 3000(PORT 환경변수)

- 교사 화면: /teacher  (PIN 입력 → 방 만들기 → QR/방 코드 띄움)
- 학생 화면: /?c=방코드 (QR로 접속)
- 수업 내용(칩 베팅 문항, 주제 카드, 질문 유형)은 content.js에서 수정
- 수업 슬라이드는 slides/deck.html (교사 화면에서 S키 또는 「슬라이드 보기」). 정답이 들어 있어 교사 PIN으로만 열림. 슬라이드를 고치면 이 파일을 바꿔 넣으면 됨
- 데이터는 서버 메모리에만 있음. 재시작하면 사라짐. 방은 12시간 뒤 자동 만료

## Replit 배포
프로젝트 올리기 → Run 명령 `npm start` → Secrets에 TEACHER_PIN 추가 → Deploy
