type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] };
type MarkdownRoot = { children: MarkdownNode[] };

/** Turns Obsidian wikilinks in prose into ordinary safe Markdown links. Code nodes are untouched. */
export function remarkWikiLinks() {
  return (tree: MarkdownRoot) => {
    const walk = (nodes: MarkdownNode[]): MarkdownNode[] => nodes.flatMap((node) => {
      if (node.type === 'code' || node.type === 'inlineCode' || node.type !== 'text' || !node.value) {
        if (node.children) node.children = walk(node.children);
        return [node];
      }
      const output: MarkdownNode[] = [];
      const pattern = /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;
      let cursor = 0;
      for (const match of node.value.matchAll(pattern)) {
        const offset = match.index ?? 0;
        if (node.value[offset - 1] === '!') continue;
        if (offset > cursor) output.push({ type: 'text', value: node.value.slice(cursor, offset) });
        const title = match[1]!.trim().split('#', 1)[0]!.trim();
        const label = match[2]?.trim() || title;
        if (title) output.push({ type: 'link', url: `/knowledge?resolve=${encodeURIComponent(title)}`, children: [{ type: 'text', value: label }] });
        cursor = offset + match[0].length;
      }
      if (!output.length) return [node];
      if (cursor < node.value.length) output.push({ type: 'text', value: node.value.slice(cursor) });
      return output;
    });
    tree.children = walk(tree.children);
  };
}
