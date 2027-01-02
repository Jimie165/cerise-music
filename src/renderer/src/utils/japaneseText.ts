const KANA = /[\u3041-\u30ff]/;

export const hasKana = (text: string): boolean => KANA.test(text);

const mark = (text: Node) => {
  const element = text.parentElement;
  element?.toggleAttribute('data-kana', hasKana(element.textContent));
};

/**
 * Marks elements whose text contains kana, so macOS can show all of it in a Japanese font. Left to
 * itself Chromium falls back by the page's language, and the Chinese font covers kana as well.
 */
export function markJapaneseText(root: Node): void {
  new MutationObserver((records) => {
    for (const { type, target, addedNodes } of records) {
      if (type === 'characterData') mark(target);
      for (const node of addedNodes) {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        // A text node is its own walker's root, which nextNode() skips.
        if (node instanceof Text) mark(node);
        while (walker.nextNode()) mark(walker.currentNode);
      }
    }
  }).observe(root, { childList: true, characterData: true, subtree: true });
}
