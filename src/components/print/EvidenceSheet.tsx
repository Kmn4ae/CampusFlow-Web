import { useEffect, useRef, useState } from "react";
import { formatWon } from "../../lib/ledgerFormat";
import type { EvidenceItem, EvidenceSheetData } from "../../types/settlement";

interface Props {
  data: EvidenceSheetData;
  /** Storage path -> signed URL. */
  urls: ReadonlyMap<string, string>;
  /** Transaction ids the user took out of this sheet. */
  excluded: ReadonlySet<number>;
  onToggle(id: number): void;
  onReadyChange(ready: boolean): void;
}

const PER_PAGE = 4;

/** Cuts a list into pages of four. */
function chunk4<T>(items: readonly T[]): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += PER_PAGE) pages.push(items.slice(i, i + PER_PAGE));
  return pages;
}

function describe(item: EvidenceItem): string {
  return `${item.occurred_on} · ${item.summary} · ${formatWon(item.amount)} (거래 #${item.id})`;
}

function ItemList({ title, items }: { title: string; items: EvidenceItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="mb-4">
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <ul className="list-disc pl-5 text-xs">
        {items.map((item) => (
          <li key={item.id}>{describe(item)}</li>
        ))}
      </ul>
    </section>
  );
}

export default function EvidenceSheet({ data, urls, excluded, onToggle, onReadyChange }: Props) {
  const shown = data.images.filter((i) => !excluded.has(i.id));
  const out = data.images.filter((i) => excluded.has(i.id));
  const pages = chunk4(shown);
  const hasList =
    data.missing.length > 0 || data.pdfs.length > 0 || out.length > 0 || data.studentMoneyOmitted > 0;

  // A photo counts as settled once it fired load or error; the key carries the URL so a new URL waits again.
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const keyOf = (i: EvidenceItem) => `${i.id}|${urls.get(i.path)}`;
  const ready = shown.every((i) => !urls.has(i.path) || settled.has(keyOf(i)));
  const lastReady = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (lastReady.current === ready) return;
    lastReady.current = ready;
    onReadyChange(ready);
  });
  const settle = (key: string) => setSettled((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));

  return (
    <div>
      {out.length > 0 && (
        <section className="mb-4 rounded border border-gray-300 p-3 print:hidden">
          <h3 className="mb-2 text-sm font-semibold">뺀 증빙</h3>
          <ul className="space-y-1 text-sm">
            {out.map((item) => (
              <li key={item.id}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked
                    aria-label={`증빙 ${item.id} 다시 넣기`}
                    onChange={() => onToggle(item.id)}
                  />
                  <span>
                    {item.occurred_on} · {item.summary}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {shown.length === 0 && <p className="py-6 text-center text-sm text-gray-600">인쇄할 증빙 사진이 없습니다.</p>}

      {pages.map((page, p) => (
        <div
          key={p}
          className={`mx-auto grid h-[268mm] w-[186mm] grid-cols-2 grid-rows-2 gap-[6mm] ${
            p < pages.length - 1 || hasList ? "break-after-page" : ""
          }`}
        >
          {page.map((item) => {
            const url = urls.get(item.path);
            return (
              <figure key={item.id} className="relative flex min-h-0 flex-col border border-gray-300 p-2">
                <label className="absolute right-1 top-1 z-10 rounded bg-white/90 px-1 text-xs print:hidden">
                  <input
                    type="checkbox"
                    checked={false}
                    aria-label={`증빙 ${item.id} 빼기`}
                    onChange={() => onToggle(item.id)}
                  />{" "}
                  빼기
                </label>
                {url ? (
                  <img
                    src={url}
                    alt={`증빙 ${item.id}`}
                    className="min-h-0 flex-1 object-contain"
                    onLoad={() => settle(keyOf(item))}
                    onError={() => settle(keyOf(item))}
                  />
                ) : (
                  <p className="flex flex-1 items-center justify-center text-sm text-gray-500">
                    사진을 불러오지 못했습니다
                  </p>
                )}
                <figcaption className="mt-1 text-xs">
                  {describe(item)}
                </figcaption>
              </figure>
            );
          })}
        </div>
      ))}

      {hasList && (
        <div className="mx-auto w-[186mm] py-4">
          <ItemList title="증빙 없음" items={data.missing} />
          <ItemList title="PDF 증빙(사진이 아니라 별도 첨부)" items={data.pdfs} />
          <ItemList title="제외한 증빙" items={out} />
          {data.studentMoneyOmitted > 0 && (
            <p className="text-xs">학생 관련 거래 {data.studentMoneyOmitted}건은 증빙철에서 제외했습니다.</p>
          )}
        </div>
      )}
    </div>
  );
}
