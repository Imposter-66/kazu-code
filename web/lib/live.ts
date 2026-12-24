// 生成しながらエディタへ書く（ライブ書き込み）の受け渡し口。
// 通信側が文字を積み、エディタ側が取り出して打つ。ファイルごとに 1 本。

export type LiveStream = {
  queue: string[];
  ended: boolean;
  ok: boolean;
  after: string;
  wake: (() => void) | null;
};

const streams = new Map<string, LiveStream>();

export function liveOf(file: string): LiveStream {
  let s = streams.get(file);
  if (!s) {
    s = { queue: [], ended: false, ok: true, after: "", wake: null };
    streams.set(file, s);
  }
  return s;
}

export function liveReset(file: string) {
  streams.delete(file);
}

export function livePush(file: string, text: string) {
  const s = liveOf(file);
  s.queue.push(text);
  s.wake?.();
}

export function liveEnd(file: string, ok: boolean, after: string) {
  const s = liveOf(file);
  s.ended = true;
  s.ok = ok;
  s.after = after;
  s.wake?.();
}
