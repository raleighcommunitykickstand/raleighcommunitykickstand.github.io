import argparse
import html
import re
import shutil
import subprocess
from pathlib import Path

from bs4 import BeautifulSoup
from bs4.element import Comment, NavigableString, Tag
from ftfy import fix_text
from PIL import Image

# Based on this script's location (utils/), so it works no matter which folder you run it from
ROOT_DIR = Path(__file__).resolve().parent.parent
NEWSLETTERS_DIR = ROOT_DIR / "newsletter"
TEMPLATE_FILE = NEWSLETTERS_DIR / "template.mjml"
LOCAL_IMAGE_DIR = NEWSLETTERS_DIR / "images"
MARKED_RENDERER = NEWSLETTERS_DIR / "render_markdown.mjs"

BASE_HTML_URL = "https://raleighcommunitykickstand.org/newsletter/"
BASE_IMAGE_URL = "https://raleighcommunitykickstand.org/newsletter/images/"

IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp"]

HEADING_SIZES = {
    "h1": "28px",
    "h2": "24px",
    "h3": "20px",
    "h4": "18px",
    "h5": "16px",
    "h6": "15px",
}


def read_markdown_file(path: Path) -> str:
    for encoding in ("utf-8", "cp1252"):
        try:
            return path.read_text(encoding=encoding)
        except UnicodeDecodeError:
            pass
    raise ValueError(f"Could not decode {path}")


def clean_markdown_text(path: Path) -> str:
    text = read_markdown_file(path)
    return fix_text(text)


def escape_text(text: str) -> str:
    return html.escape(text, quote=True)


def parse_markdown(md: str) -> tuple[str, list[tuple[str, str]]]:
    """
    Returns (title, [(section_title, section_body), ...]).

    '# ' and '## ' lines only count outside ``` code fences and <!-- comments -->.
    Text between the title and the first '## ' becomes a section with title "".
    """
    newsletter_title = None
    sections = []
    current_title = ""
    current_lines = []
    in_fence = False
    in_comment = False

    for line in md.splitlines():
        stripped = line.strip()
        is_heading_candidate = not in_fence and not in_comment

        if stripped.startswith(("```", "~~~")) and not in_comment:
            in_fence = not in_fence
        elif not in_fence:
            # Track <!-- ... --> that may span several lines
            pos = 0
            while True:
                if in_comment:
                    end = line.find("-->", pos)
                    if end == -1:
                        break
                    in_comment, pos = False, end + 3
                else:
                    start = line.find("<!--", pos)
                    if start == -1:
                        break
                    in_comment, pos = True, start + 4

        if is_heading_candidate:
            title_match = re.match(r"^#\s+(.+?)\s*$", line)
            if title_match and newsletter_title is None:
                newsletter_title = title_match.group(1).strip().upper()
                continue

            section_match = re.match(r"^##\s+(.+?)\s*$", line)
            if section_match:
                body = "\n".join(current_lines).strip()
                if current_title or body:
                    sections.append((current_title, body))
                current_title = section_match.group(1).strip()
                current_lines = []
                continue

        current_lines.append(line)

    body = "\n".join(current_lines).strip()
    if current_title or body:
        sections.append((current_title, body))

    if newsletter_title is None:
        raise ValueError("Missing top-level '# Newsletter Title'")

    if not any(title for title, _ in sections):
        raise ValueError("Expected at least one '##' section")

    return newsletter_title, sections


def markdown_to_html_with_marked(md: str) -> str:
    node_exe = shutil.which("node")
    if not node_exe:
        raise FileNotFoundError("Could not find node on PATH")

    if not MARKED_RENDERER.exists():
        raise FileNotFoundError(f"Missing Marked helper: {MARKED_RENDERER}")

    result = subprocess.run(
        [node_exe, str(MARKED_RENDERER)],
        input=md,
        text=True,
        capture_output=True,
        check=True,
    )
    return result.stdout


def resolve_and_validate_image(src: str) -> tuple[str, str]:
    """
    Returns (production_url, filename).
    """
    src = (src or "").strip()
    if not src:
        raise ValueError("Empty image src")

    if re.match(r"^https?://", src, flags=re.IGNORECASE):
        return src, Path(src).name

    filename = Path(src).name
    local_path = LOCAL_IMAGE_DIR / filename

    if not local_path.exists():
        raise FileNotFoundError(f"Image not found: {filename}\nExpected at: {local_path}\nOriginal src: {src}")

    return BASE_IMAGE_URL + filename, filename


def paragraph_is_only_image(node: Tag) -> Tag | None:
    meaningful_children = []

    for child in node.contents:
        if isinstance(child, NavigableString):
            if child.strip():
                meaningful_children.append(child)
        elif isinstance(child, Tag):
            meaningful_children.append(child)

    if (
        len(meaningful_children) == 1
        and isinstance(meaningful_children[0], Tag)
        and meaningful_children[0].name.lower() == "img"
    ):
        return meaningful_children[0]

    return None


def paragraph_is_caption_only(text: str) -> bool:
    # Photo by / Photos by / Flyer by / Flyers by
    return re.match(r"(photos?|flyers?)\s+by\b", text.strip(), flags=re.IGNORECASE) is not None


def mj_text_block(content: str, align: str = "left", extra_attrs: str = "") -> str:
    attr_map = {"color": "#ffffff", "align": align, "padding": "0 0 16px 0"}
    # extra_attrs override the defaults; a duplicate attribute would be ignored by MJML
    attr_map.update(re.findall(r'([\w-]+)="([^"]*)"', extra_attrs))
    attrs = "".join(f' {name}="{value}"' for name, value in attr_map.items())

    return f"""<mj-text{attrs}>
          {content}
        </mj-text>"""


def mj_image_block(src: str, alt: str, filename: str) -> str:
    image_path = LOCAL_IMAGE_DIR / filename

    with Image.open(image_path) as image:
        width, height = image.size
        aspect_ratio = width / height

    if aspect_ratio >= 1.5:
        mjml_width = "560px"
    elif aspect_ratio >= 1.1:
        mjml_width = "480px"
    else:
        mjml_width = "400px"

    return f"""
        <mj-image
          src="{escape_text(src)}"
          alt="{escape_text(alt)}"
          width="{mjml_width}"
          fluid-on-mobile="true"
          align="center"
          padding="0 0 16px 0"
        />
        """.strip()


def get_attr_text(node: Tag, attr: str, default: str = "") -> str:
    value = node.get(attr)
    if value is None:
        return default
    if isinstance(value, list):
        return " ".join(str(item) for item in value)
    return str(value)


def render_inline_html(node) -> str:
    # <!-- comments --> are NavigableStrings in bs4; drop them, don't print them
    if isinstance(node, Comment):
        return ""

    if isinstance(node, NavigableString):
        return escape_text(str(node))

    if not isinstance(node, Tag):
        return ""

    name = node.name.lower()
    inner = "".join(render_inline_html(child) for child in node.children)

    if name in {"strong", "b"}:
        return f"<strong>{inner}</strong>"

    if name in {"em", "i"}:
        return f"<em>{inner}</em>"

    if name == "code":
        return (
            '<code style="'
            "background:#111;"
            "color:#f5f5f5;"
            "padding:2px 4px;"
            "border-radius:3px;"
            "font-family:Courier New, Courier, monospace;"
            '">'
            f"{inner}"
            "</code>"
        )

    if name == "a":
        href = escape_text(get_attr_text(node, "href"))
        return f'<a href="{href}" style="color:#148378; text-decoration:underline;">{inner}</a>'

    if name == "br":
        return "<br />"

    if name == "img":
        # Image sharing a line with text: keep it inline instead of dropping it
        src, filename = resolve_and_validate_image(get_attr_text(node, "src"))
        alt = escape_text(get_attr_text(node, "alt") or filename)
        return f'<img src="{escape_text(src)}" alt="{alt}" style="max-width:100%; height:auto;" />'

    if name in {"ul", "ol"}:
        # Nested list inside a list item or blockquote
        return f"<{name}>{inner}</{name}>"

    if name == "li":
        return f"<li>{inner}</li>"

    if name == "p":
        # Paragraph inside a blockquote or loose list item: keep paragraph breaks
        return f'<p style="margin:0 0 12px 0;">{inner}</p>'

    if name == "span":
        return inner

    return inner


def render_paragraph_block(node: Tag) -> str:
    image = paragraph_is_only_image(node)
    if image is not None:
        # src, filename = resolve_and_validate_image(image.get("src", ""))
        src, filename = resolve_and_validate_image(get_attr_text(image, "src"))
        alt = get_attr_text(image, "alt") or filename
        return mj_image_block(src, alt, filename)

    content = "".join(render_inline_html(child) for child in node.children).strip()
    if not content:
        return ""

    if paragraph_is_caption_only(content):
        return mj_text_block(
            content,
            align="center",
            extra_attrs='font-size="13px" color="#dae0e5" padding-bottom="12px"',
        )

    return mj_text_block(content)


def render_pre_block(node: Tag) -> str:
    code_text = node.get_text()
    content = (
        '<pre style="'
        "margin:0; "
        "white-space:pre-wrap; "
        "background:#111; "
        "color:#f5f5f5; "
        "padding:12px; "
        "border-radius:4px; "
        "font-family:Courier New, Courier, monospace; "
        "font-size:14px; "
        "line-height:1.5;"
        '">'
        f"{escape_text(code_text)}"
        "</pre>"
    )
    return mj_text_block(content)


def render_list_block(node: Tag) -> str:
    tag_name = node.name.lower()
    items = []

    for li in node.find_all("li", recursive=False):
        if not isinstance(li, Tag):
            continue
        li_html = "".join(render_inline_html(child) for child in li.children).strip()
        items.append(f"<li>{li_html}</li>")

    return mj_text_block(f"<{tag_name}>{''.join(items)}</{tag_name}>")


def render_blockquote_block(node: Tag) -> str:
    content = "".join(render_inline_html(child) for child in node.children).strip()
    block = f'<div style="border-left:4px solid #148378; padding-left:12px; color:#dae0e5;">{content}</div>'
    return mj_text_block(block)


def render_heading_block(node: Tag) -> str:
    name = node.name.lower()
    content = "".join(render_inline_html(child) for child in node.children).strip()

    return mj_text_block(
        content,
        extra_attrs=(f'font-size="{HEADING_SIZES[name]}" font-weight="700" line-height="1.2" padding-bottom="10px"'),
    )


def render_image_block(node: Tag) -> str:
    src, filename = resolve_and_validate_image(get_attr_text(node, "src"))
    alt = get_attr_text(node, "alt") or filename
    return mj_image_block(src, alt, filename)


def html_block_to_mjml(node: Tag) -> str:
    name = node.name.lower()

    if name == "p":
        return render_paragraph_block(node)

    if name == "pre":
        return render_pre_block(node)

    if name in {"ul", "ol"}:
        return render_list_block(node)

    if name == "blockquote":
        return render_blockquote_block(node)

    if name == "hr":
        return """
        <mj-divider
          border-width="1px"
          border-style="solid"
          border-color="#148378"
          padding="8px 0 24px 0"
        />
        """.strip()

    if name == "img":
        return render_image_block(node)

    if name == "table":
        return mj_text_block(str(node))

    if name in HEADING_SIZES:
        return render_heading_block(node)

    return mj_text_block(str(node))


def section_body_to_mjml(body: str) -> str:
    html_body = markdown_to_html_with_marked(body)
    soup = BeautifulSoup(html_body, "html.parser")
    rendered_blocks = []

    for node in soup.contents:
        # Commented-out markdown (<!-- ... -->) should not appear in the email
        if isinstance(node, Comment):
            continue

        if isinstance(node, NavigableString):
            text = str(node).strip()
            if text:
                rendered_blocks.append(mj_text_block(escape_text(text)))
            continue

        if isinstance(node, Tag):
            block = html_block_to_mjml(node)
            if block:
                rendered_blocks.append(block)

    return "\n        ".join(rendered_blocks)


def render_section(title: str, body: str) -> str:
    # An untitled section (intro text before the first ##) gets no heading
    title_block = ""
    if title:
        title_block = f"""<mj-text
          font-family="'Courier New', Courier, monospace"
          color="#148378"
          font-size="32px"
          line-height="1.05"
          font-weight="700"
          align="center"
          padding-bottom="14px"
        >
          {escape_text(title.upper())}
        </mj-text>
        """

    return f"""
    <mj-section>
      <mj-column background-color="#1d2124" border="2px solid #f7f573">
        {title_block}{section_body_to_mjml(body)}
      </mj-column>
    </mj-section>
    """.strip()


def compile_mjml_to_html(mjml_path: Path):
    html_path = mjml_path.with_suffix(".html")
    npx_exe = shutil.which("npx.cmd") or shutil.which("npx")

    if not npx_exe:
        raise FileNotFoundError("Could not find npx or npx.cmd on PATH")

    cmd = f'npx mjml "{mjml_path.as_posix()}" -o "{html_path.as_posix()}"'
    # Run from the repo root so npx finds the mjml in node_modules there
    subprocess.run(cmd, shell=True, check=True, cwd=ROOT_DIR)
    add_noindex(html_path)
    print(f"Compiled {html_path}")


def add_noindex(html_path: Path):
    # The web copy stays public (emails link to it) but stays out of search results
    html = html_path.read_text(encoding="utf-8")
    if 'name="robots"' not in html:
        html = html.replace("<head>", '<head>\n  <meta name="robots" content="noindex">', 1)
        html_path.write_text(html, encoding="utf-8")


def create_mjml(month_slug: str) -> Path:
    markdown_file = NEWSLETTERS_DIR / f"{month_slug}.md"
    output_file = NEWSLETTERS_DIR / f"{month_slug}.mjml"
    html_link = f"{BASE_HTML_URL}{month_slug}.html"

    template = TEMPLATE_FILE.read_text(encoding="utf-8")
    markdown = clean_markdown_text(markdown_file)

    # Classic Outlook for Windows (and some other email apps) can't show .webp; email copies
    # are .jpg/.png (made by utils/convert_images.py). Warn, but still build.
    webp_images = re.findall(r"!\[[^\]]*\]\(([^)\s]+\.webp)\)", re.sub(r"<!--.*?-->", "", markdown, flags=re.S))
    if webp_images:
        print(
            f"  WARNING {month_slug}.md uses .webp images that won't show in classic Outlook; "
            f"use the .jpg/.png copies instead: {', '.join(Path(p).name for p in webp_images)}"
        )

    newsletter_title, sections = parse_markdown(markdown)

    rendered_sections = [render_section(section_title, section_body) for section_title, section_body in sections]
    content_sections = "\n\n".join(rendered_sections)

    result = template
    result = result.replace("{{ NEWSLETTER_TITLE }}", escape_text(newsletter_title))
    result = result.replace("{{ VIEW_IN_BROWSER }}", html_link)
    result = result.replace("{{ CONTENT_SECTIONS }}", content_sections)

    output_file.write_text(result, encoding="utf-8")
    print(f"Wrote {output_file}")

    compile_mjml_to_html(output_file)
    return output_file


def write_newsletters_js(slugs: list[str]):
    js_path = NEWSLETTERS_DIR / "newsletters.js"
    sorted_slugs = sorted(slugs, key=slug_key)

    js_content = "const newsletters = [\n"
    for slug in sorted_slugs:
        js_content += f'  "{slug}",\n'
    js_content += "];\n"

    js_path.write_text(js_content, encoding="utf-8")
    print(f"Wrote {js_path}")


def iter_newsletter_markdown_files():
    return sorted(path for path in NEWSLETTERS_DIR.glob("*.md") if path.name.lower() != "template.md")


def slug_key(slug: str) -> str:
    # Old files use underscores (2026_10), new ones dashes (2026-11); compare them as equals
    return slug.replace("_", "-").lower()


def main():
    parser = argparse.ArgumentParser(
        description="Build newsletter MJML/HTML from markdown. With no arguments, builds only the newest issue."
    )
    parser.add_argument("issues", nargs="*", help="issues to build, e.g. 2026-11 (2026_11 also works)")
    parser.add_argument("--all", action="store_true", help="rebuild every issue, including ones already sent")
    args = parser.parse_args()

    md_files = iter_newsletter_markdown_files()

    if not md_files:
        print(f"No markdown files found in {NEWSLETTERS_DIR}")
        return

    slugs = []

    for md_file in md_files:
        # YYYY-MM.md / YYYY-MM-name.md (new) or YYYY_MM.md / YYYY_MM_name.md (old)
        match = re.fullmatch(r"\d{4}[-_]\d{2}(?:[-_].+)?", md_file.stem)

        if not match:
            print(f"Skipping {md_file.name} (expected format YYYY-MM.md or YYYY-MM-name.md)")
            continue

        # Use the full stem so 2026_09_fundraiser gets its own slide
        slugs.append(md_file.stem)

    if not slugs:
        print(f"No newsletter markdown files found in {NEWSLETTERS_DIR}")
        return

    # Sent issues are only rebuilt when asked for, so their web copies don't change by accident
    if args.all:
        to_build = slugs
    elif args.issues:
        by_key = {slug_key(s): s for s in slugs}
        to_build = []
        for issue in args.issues:
            slug = by_key.get(slug_key(Path(issue).stem))
            if slug is None:
                raise SystemExit(f"No newsletter named {issue} in {NEWSLETTERS_DIR}")
            to_build.append(slug)
    else:
        to_build = [max(slugs, key=slug_key)]

    for slug in to_build:
        try:
            create_mjml(slug)
        except Exception as e:
            print(f"Failed for {slug}.md: {e}")

    # Always list every issue, built this run or not
    write_newsletters_js(slugs)


if __name__ == "__main__":
    main()
