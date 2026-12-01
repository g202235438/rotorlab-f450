# Rotor Lab F450 저소음 프로펠러 탐색

**우승한 팀 · 2026년 12월 1일 팀프로젝트 발표**

F450 프로펠러의 형상과 예상 소음을 시뮬레이터에서 비교하고, 분홍색 토로이달 2루프 시제품을 3D 프린팅해 기본형과 실제 회전음을 비교했습니다.

[A/B 설문 참여](https://f450-listening-ab.bubblyparsnip5.chatgpt.site/) · [설문 결과 보기](evidence/survey-results.md)

## 데모 실행

**[Rotor Lab 3D 시뮬레이터 열기](https://g202235438.github.io/rotorlab-f450/)**

링크를 누르면 브라우저에서 바로 실행됩니다.

- [설계 예시 갤러리](https://g202235438.github.io/rotorlab-f450/examples/)
- [실제 녹음 비교 · A/B 청취](https://g202235438.github.io/rotorlab-f450/evidence/)
- [상세 실험실](https://g202235438.github.io/rotorlab-f450/lab.html)
- [실물 시연 영상 6초](media/demo.mp4) · 기본형 3초, 분홍형 3초 순서

프로젝트를 내려받아 로컬에서 실행하려면 Node.js 환경에서 `npm run dev`를 사용하세요.


## 시뮬레이션에서 후보 비교

1. 오픈 2엽을 기준으로, 토로이달 2루프와 넓은 간격 토로이달 도안을 같은 조건에서 비교했습니다.
2. F450 총질량 1.4 kg, 직경 254 mm, 자유 공간 호버, 기체에서 2 m 떨어진 세 지점을 기준으로 비교했습니다.
3. [모델 재계산](tools/compare-presets.mjs)의 평균 예측치는 오픈 2엽 61.0, 토로이달 2루프 62.9, 넓은 간격형 63.2 dB(A)였습니다. 별도의 [2~5엽 최적화](designs/README.md)에서는 5엽이 52.0 dB(A)로 가장 낮았습니다. 실물 시연은 분홍색 토로이달형으로 진행했습니다.

![Rotor Lab 3D에서 F450 호버와 가상 소음계가 표시된 화면](media/simulator.png)

## 실물 영상에서 확인한 결과

영상 프레임에서 기본형과 분홍색 루프형을 확인했고, 팀에서 같은 촬영용 휴대폰을 사용했다고 확인했습니다. 각 영상의 후반 회전 구간에서 3초씩 분석했습니다. 구간과 휴대폰 소음계의 읽은 값은 [CSV](evidence/windows.csv)에 기록했습니다. 후반 구간은 한 번 더 비교할 수 있도록 네 영상에서 각각 선택했습니다. 거리·RPM·추력·녹음 게인·앱 교정·가중 방식은 확인되지 않았습니다.

| 지표 | 비교 A (기본형 → 분홍형) | 비교 B (기본형 → 분홍형) |
|---|---:|---:|
| 80~6,000 Hz에서 가장 강한 성분 | 459 → 160 Hz | 429 → 199 Hz |
| 스펙트럼 중심 | 2,022.5 → 1,884.4 Hz | 2,260.6 → 2,215.8 Hz |
| 2~6 kHz 에너지 비중 | 39.2 → 33.7% | 46.3 → 44.6% |
| 영상 오디오 RMS | −20.18 → −20.26 dBFS | −12.74 → −14.95 dBFS |
| 휴대폰 앱 표시 3점 중앙값 | 74.9 → 76.0 dB | 77.2 → 77.6 dB |

분홍형은 두 비교에서 가장 강한 성분과 스펙트럼 중심이 낮았습니다. RMS는 비교 B에서 2.21 dB 낮았고 비교 A에서는 거의 같았습니다. 휴대폰 앱의 세 시점 중앙값은 두 비교에서 분홍형이 조금 높았습니다. dBFS는 디지털 녹음 레벨입니다. 고정 거리·동일 추력과 교정된 소음계에서 반복 측정하면 실제 소음 감소량을 검증할 수 있습니다.

고음 비중의 감소는 덜 날카롭게 들릴 수 있다는 가설을 뒷받침합니다. 청취 선호는 비교 페이지에서 A/B 음원을 같은 RMS로 맞춰 재생한 뒤 투표로 기록할 수 있습니다. 이 문서에 기록된 수치는 영상 오디오 분석 결과입니다. [드론 소음과 청감 실험 연구](https://doi.org/10.3390/ijerph19063152)

## 근거와 재현 범위

| 확인할 내용 | 자료 | 검증 범위 |
|---|---|---|
| 3D 형상과 예상값 | [시뮬레이터 문서](SIMULATOR.md), [STL](hover/), [모델 재계산](tools/compare-presets.mjs) | 1.4 kg 자유 공간 호버 조건의 모델 예측 |
| 실물 회전과 녹음 | [시연 영상](media/demo.mp4), [비교 구간](evidence/windows.csv), [음향 결과](dist/evidence/results.json) | 두 녹음 쌍의 후반 3초 |
| 저감 목표와 변형 예시 | [설계도](dist/examples/assets/) | 모터당 350 gf 기준, 3 dBA 저감 목표 |
| 듣기 선호 | [블라인드 A/B 설문 결과](evidence/survey-results.md) | 재생 RMS를 맞춘 녹음의 청취 평가 |

## 재현

```sh
npm ci
npm run build
npm test
node tools/compare-presets.mjs
python tools/analyze_clips.py
```

음원 분석 스크립트에는 NumPy가 필요합니다. 포함된 WAV 클립은 원본 영상에서 음량 보정 없이 추출했습니다. 1초 Hann 창과 50% 겹침으로 스테레오 각 채널의 스펙트럼 에너지를 평균했습니다. 휴대폰 표시값은 [영상 프레임](media/meter-frames.jpg)에서 읽었습니다. 시뮬레이터 세부 구현은 [Rotor Lab 문서](SIMULATOR.md)를 참고하세요.


## 설계 예시와 후속 평가 기준

[기본형·토로이달형·덕트형](dist/examples/assets/q5.png)의 구조 비교와 [폭을 줄인 3엽](dist/examples/assets/q1.png), [끝단 하중 완화 2엽](dist/examples/assets/q2.png), [하중 분산 2엽](dist/examples/assets/q3.png), [부분 톱니 2엽](dist/examples/assets/q4.png)의 개념도를 포함했습니다. 덕트형은 형상 비교 자료로 제공됩니다. 설계도의 350 gf(약 3.43 N)는 1.4 kg 기체가 수평 호버한다고 가정한 모터당 추력이고, 3 dBA 감소는 후속 시험 목표입니다.
