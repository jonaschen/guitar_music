import {test, expect} from '@playwright/test';
import {rootStamp} from '../src/rootPracticeDocument';

test('editing chords and bar boundaries under low-frequency spectrogram syncs adjacent sections and main studio views simultaneously', async ({
  page,
  request,
}) => {
  test.setTimeout(120000);

  // 1) Enter Chorus (4.00..10.00s, Bars 3..5) from Song Structure page:
  await page.goto('/?practice=structure&job=fixture-song');
  await page.getByRole('button', {name: '選取第 2 段 副歌', exact: true}).click();
  await page.getByRole('link', {name: '鎖定這段練和弦', exact: true}).click();
  await expect(page.getByRole('heading', {name: '已鎖定：副歌', exact: true})).toBeVisible();

  const editor = page.getByRole('region', {name: '頻譜下方我的和弦與小節邊界編輯'});
  await expect(editor).toBeVisible();

  // 2) Adjust section-leading bar boundary (Bar 3 start: 4 -> 3.8), internal bar boundary (Bar 4 start: 6 -> 6.2),
  //    and section-trailing bar boundary (Bar 5 end: 10 -> 10.3):
  await editor.getByLabel('Bar 3 起點秒數').fill('3.8');
  await editor.getByLabel('Bar 4 起點秒數').fill('6.2');
  await editor.getByLabel('Bar 5 終點秒數').fill('10.3');

  const previewBanner = editor.getByLabel('前後段落連動預覽');
  await expect(previewBanner).toContainText('前奏');
  await expect(previewBanner).toContainText(rootStamp(3.8));
  await expect(previewBanner).toContainText('尾奏');
  await expect(previewBanner).toContainText(rootStamp(10.3));

  // 3) Fill chords directly in the bar cells under "我的和弦":
  await editor.getByLabel('Bar 3 和弦輸入').fill('Fmaj7');
  await editor.getByLabel('Bar 4 和弦輸入').fill('G7');
  await editor.getByLabel('Bar 5 和弦輸入').fill('Am7');

  // 4) Apply safely across the entire studio:
  await editor.getByRole('button', {name: '套用到整個工作室', exact: true}).click();
  await expect(editor.getByLabel('工作室同步狀態')).toContainText('已同步套用到整個工作室');

  // Locked section header & spectrogram "我的和弦時間軸" immediately reflect shifted bounds & chords:
  await expect(page.getByLabel('鎖定歌曲段落')).toContainText(`${rootStamp(3.8)}–${rootStamp(10.3)}`);
  await expect(page.getByLabel('我的和弦時間軸').getByRole('button')).toContainText([
    'Fmaj7',
    'G7',
    'Am7',
  ]);

  // Narrow viewport safety (390px iPhone width):
  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({width: 1280, height: 800});

  // 5) SongStructurePage sees coupled adjacent sections (前奏 0..3.8, 副歌 3.8..10.3, 尾奏 10.3..12):
  await page.goto('/?practice=structure&job=fixture-song');
  const sectionList = page.getByLabel('歌曲段落清單');
  await expect(sectionList).toContainText(`1. 前奏${rootStamp(0)}–${rootStamp(3.8)}`);
  await expect(sectionList).toContainText(`2. 副歌${rootStamp(3.8)}–${rootStamp(10.3)}`);
  await expect(sectionList).toContainText(`3. 尾奏${rootStamp(10.3)}–${rootStamp(12)}`);

  // 6) Whole-song RootPractice spectrogram sees the exact same "我的和弦" and studio bar boundaries:
  await page.goto('/?practice=roots&visual=1&job=fixture-song');
  await expect(page.getByLabel('我的和弦時間軸').getByRole('button')).toContainText([
    'Fmaj7',
    'G7',
    'Am7',
  ]);

  // 7) Main studio ChordSongPage (/?job=fixture-song) sees the exact same bar boundaries AND chords simultaneously:
  await page.goto('/?job=fixture-song');
  const sheet = page.getByLabel('和弦譜');
  await expect(sheet).toBeVisible();
  const bar3 = sheet.getByLabel('Bar 3', {exact: true});
  const bar4 = sheet.getByLabel('Bar 4', {exact: true});
  const bar5 = sheet.getByLabel('Bar 5', {exact: true});
  await expect(bar3.getByRole('button', {name: /Fmaj7/})).toHaveAttribute('data-start', '3.8');
  await expect(bar3.getByRole('button', {name: /Fmaj7/})).toHaveAttribute('data-end', '6.2');
  await expect(bar4.getByRole('button', {name: /G7/})).toHaveAttribute('data-start', '6.2');
  await expect(bar4.getByRole('button', {name: /G7/})).toHaveAttribute('data-end', '8');
  await expect(bar5.getByRole('button', {name: /Am7/})).toHaveAttribute('data-start', '8');
  await expect(bar5.getByRole('button', {name: /Am7/})).toHaveAttribute('data-end', '10.3');

  // 8) Original job.score analysis remains 100% immutable:
  const inv = await (await request.get('/backend/fixture/invariants')).json();
  expect(inv).toEqual({original_job_score_unchanged: true});
});
