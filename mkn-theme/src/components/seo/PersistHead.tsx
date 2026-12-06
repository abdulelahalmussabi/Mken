/**
 * Re-apply tenant title/description if hydration replaces them with the
 * platform defaults or the raw slug. Leaves a more specific page description alone.
 */
export function PersistHead({
  title,
  description,
  canonical,
  replaceTitles,
  replaceDescriptions,
  replaceCanonicals = [],
}: {
  title: string;
  description: string;
  canonical?: string;
  replaceTitles: string[];
  replaceDescriptions: string[];
  replaceCanonicals?: string[];
}) {
  const payload = JSON.stringify({
    title,
    description,
    canonical: canonical || "",
    replaceTitles,
    replaceDescriptions,
    replaceCanonicals,
  });

  return (
    <script
      dangerouslySetInnerHTML={{
        __html: `(function(){var p=${payload};function apply(){var title=document.title||"";if(!title||p.replaceTitles.indexOf(title)!==-1){document.title=p.title;}var m=document.querySelector('meta[name="description"]');var content=m?m.getAttribute("content")||"":"";if(!content||p.replaceDescriptions.indexOf(content)!==-1){if(!m){m=document.createElement("meta");m.setAttribute("name","description");document.head.appendChild(m);}m.setAttribute("content",p.description);}if(p.canonical){var link=document.querySelector('link[rel="canonical"]');var href=link?link.href.replace(/\\/$/,""):"";if(!link){link=document.createElement("link");link.rel="canonical";document.head.appendChild(link);href="";}if(!href||p.replaceCanonicals.indexOf(href)!==-1){link.href=p.canonical;}}}apply();var n=0;var id=setInterval(function(){apply();if(++n>8)clearInterval(id);},400);})();`,
      }}
    />
  );
}
