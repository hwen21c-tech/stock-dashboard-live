#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""🎬 쇼츠 영상 생성기 이중 배속 재발 방지 게이트 (2026-12-10)

배경: 한국어 무료 성우(/api/tts)는 사용자가 고른 속도(rate 1.12~1.20x)가 이미 적용된 음성으로 온다.
      여기에 WebAudio playbackRate 를 한 번 더 곱해(1.20 × 1.38 ≈ 1.65배속) 다람쥐처럼 빨라진 사고가 있었다.
지금 규칙:
  · 자동 배속 맞춤(fitSpeedsToLimit · PBR_MAX)은 없다 — 배속을 더 곱하지 않는다.
  · 한국어 성우는 pbr = 1 (서버 rate 가 곧 사용자가 고른 속도), ElevenLabs 는 pbr = 사용자가 고른 속도.
  · 무음 트리밍(trimAudioSilence) · TAIL 0.08 · GAP 0.06 은 유지한다.
  · 58초를 넘으면 속도를 올리지 않고 '대본 분량상 OO초' 안내만 한다(영상은 대본 속도대로 길어진다).

사용: python3 sd_live/scripts/check_shorts_no_double_speed.py
"""
import sys

FILES = [
    '/workspace/deploy_repo/preview-content-v2.html',
    '/workspace/sd_live/public/preview-content-v2.html',
    '/workspace/sd_live/public/content-v2.html',
]

MUST_NOT = [
    ('fitSpeedsToLimit', '자동 배속 맞춤 함수가 되살아났다 — 배속이 두 번 곱해진다'),
    ('PBR_MAX', '배속 상한 상수가 되살아났다'),
    ('자동 조정했습니다', '옛 자동 배속 안내 문구가 남아 있다'),
]
MUST = [
    ('function trimAudioSilence', '무음 트리밍이 사라졌다 — 컷마다 말이 뚝 끊긴다'),
    ('var TAIL = 0.08', '컷 끝 여유(TAIL 0.08)가 바뀌었다'),
    ('GAP = 0.06', '컷 사이 여백(GAP 0.06)이 바뀌었다'),
    ('var pbr = isKo ? 1 : spd', '한국어 성우 재생 배속이 1이 아니다(이중 배속)'),
    ('var pbr = c.pbr || 1;', '계획 단계에서 컷 배속을 더 곱하고 있다'),
    ('대본 분량상', '58초 초과 안내 문구가 없다'),
]


def main():
    bad = 0
    for path in FILES:
        try:
            src = open(path, encoding='utf-8').read()
        except OSError as e:
            print('❌ 읽기 실패', path, e)
            bad += 1
            continue
        probs = []
        for tok, why in MUST_NOT:
            if tok in src:
                probs.append('%s → %s' % (tok, why))
        for tok, why in MUST:
            if tok not in src:
                probs.append('없음: %s → %s' % (tok, why))
        if probs:
            bad += 1
            print('❌', path)
            for p in probs:
                print('   ·', p)
        else:
            print('✅', path)
    if bad:
        print('\n❌ 이중 배속 게이트 실패 — %d개 파일' % bad)
        return 1
    print('\n✅ 이중 배속 게이트 PASS — 3개 파일 모두 자동 배속 없음(사용자 속도 그대로)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
