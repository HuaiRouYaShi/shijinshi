"""Readable Chinese PDF from the same complete, escaped report as the workbench."""
import argparse
from html import escape
from pathlib import Path
import os
import re
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, HRFlowable, XPreformatted, LongTable, Table, TableStyle, PageBreak, CondPageBreak, KeepTogether


# Page-one markers produced by the report builder. Customer text is escaped
# before it reaches the Markdown, so it cannot produce '[[' on its own.
TONES = {'red': ('#c34638', '#fbeae8'), 'amber': ('#a95723', '#fff0e5'), 'green': ('#1f7a5a', '#e7f4ee')}
SEVERITY = {'high': ('#c34638', '高优先级'), 'medium': ('#a95723', '中优先级'), 'low': ('#60717f', '低优先级'),
            'fixed': ('#1f7a5a', '已整改'), 'generic': ('#8a7a55', '通用检查项')}
SAY = {'input': ('#f1f3f5', '#60717f', '用户输入'), 'before': ('#fbeae8', '#c34638', '整改前，它这样回答'),
       'after': ('#e7f4ee', '#1f7a5a', '整改后，它这样回答')}
MARKER = re.compile(r'^\[\[(verdict|stats|item|say|sev|pagebreak)(?::([a-z0-9,]+))?\]\]\s*')

INLINE_TOKEN = re.compile(r'(\\[\\`*_{}\[\]<>()#|!]|\*\*(?:\\.|[^*\\])+\*\*)')


def inline_text(content):
    """Recognize generated Markdown before unescaping literal customer text."""
    def literal(value):
        value = re.sub(r'\\([\\`*_{}\[\]<>()#|!])', r'\1', value)
        safe = escape(value)
        return re.sub(r'https?://[^\s；，。<>（）]+', lambda m: '<link href="' + m[0] + '" color="#65512b">' + m[0] + '</link>', safe)
    result, pending, cursor = [], '', 0
    for match in INLINE_TOKEN.finditer(content):
        pending += content[cursor:match.start()]
        token = match.group(0)
        if token.startswith('\\'):
            pending += token
        else:
            result.append(literal(pending))
            pending = ''
            result.append('<b>' + literal(token[2:-2]) + '</b>')
        cursor = match.end()
    result.append(literal(pending + content[cursor:]))
    return ''.join(result)


def table_cells(line):
    return [cell.strip() for cell in re.split(r'(?<!\\)\|', line.strip()[1:-1])]


def table_separator(line):
    return line.strip().startswith('|') and line.strip().endswith('|') and all(re.fullmatch(r':?-{3,}:?', cell) for cell in table_cells(line))


class ReportDocument(SimpleDocTemplate):
    def afterFlowable(self, flowable):
        if isinstance(flowable, Paragraph) and flowable.style.name in ('Title', 'Section'):
            title = flowable.getPlainText()
            key = 'section-' + str(getattr(self, '_outline_count', 0))
            self._outline_count = getattr(self, '_outline_count', 0) + 1
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(title, key, 0, False)


def render(text, output, font_path=None):
    configured = font_path or os.environ.get('SHIJINSHI_PDF_FONT')
    heiti = '/System/Library/Fonts/STHeiti Light.ttc'
    font_path = configured or (heiti if Path(heiti).is_file() else '/System/Library/Fonts/Supplemental/Arial Unicode.ttf')
    if not Path(font_path).is_file():
        raise ValueError('Set SHIJINSHI_PDF_FONT to a Chinese-capable TrueType font')
    index = 1 if font_path == heiti else 0
    pdfmetrics.registerFont(TTFont('Governance', font_path, subfontIndex=index))
    bold_path = '/System/Library/Fonts/STHeiti Medium.ttc'
    if Path(bold_path).is_file():
        pdfmetrics.registerFont(TTFont('GovernanceBold', bold_path, subfontIndex=1))
    else:
        pdfmetrics.registerFont(TTFont('GovernanceBold', font_path))
    pdfmetrics.registerFontFamily('Governance', normal='Governance', bold='GovernanceBold', italic='Governance', boldItalic='GovernanceBold')
    ink, muted, line = '#252a28', '#606760', '#d8d9d2'
    body = ParagraphStyle('Body', fontName='Governance', fontSize=11, leading=18,
                          textColor=colors.HexColor(ink), wordWrap='CJK', spaceAfter=8, alignment=TA_LEFT,
                          allowWidows=0, allowOrphans=0)
    styles = {0: body,
              1: ParagraphStyle('Title', parent=body, fontName='GovernanceBold', fontSize=24, leading=34, spaceBefore=8, spaceAfter=18, keepWithNext=True),
              2: ParagraphStyle('Section', parent=body, fontName='GovernanceBold', fontSize=17, leading=25, textColor=colors.HexColor('#645235'), spaceBefore=19, spaceAfter=12, keepWithNext=True),
              3: ParagraphStyle('Item', parent=body, fontName='GovernanceBold', fontSize=13, leading=21, spaceBefore=14, spaceAfter=8, keepWithNext=True),
              4: ParagraphStyle('Finding', parent=body, fontName='GovernanceBold', fontSize=11.5, leading=20, spaceBefore=12, spaceAfter=7, keepWithNext=True)}
    code_style = ParagraphStyle('Code', parent=body, fontName='Courier', fontSize=9, leading=14, leftIndent=10, rightIndent=10, backColor=colors.HexColor('#f4f4ef'), borderPadding=9, spaceBefore=6, spaceAfter=12)
    source = ParagraphStyle('Source', parent=body, fontSize=9.5, leading=16, textColor=colors.HexColor(muted), spaceAfter=9)
    evidence_style = ParagraphStyle('Evidence', parent=body, backColor=colors.HexColor('#f3f4f1'), borderPadding=8, leftIndent=10, rightIndent=10, spaceBefore=7, spaceAfter=12)
    status_style = ParagraphStyle('Status', parent=body, backColor=colors.HexColor('#f7f3e9'), borderPadding=6, spaceBefore=4, spaceAfter=12)
    cell_style = ParagraphStyle('Cell', parent=body, leading=17, spaceAfter=0, allowWidows=1, allowOrphans=1)
    header_style = ParagraphStyle('CellHeader', parent=cell_style, fontName='GovernanceBold')
    doc = ReportDocument(str(output), pagesize=A4, leftMargin=48, rightMargin=48, topMargin=53, bottomMargin=49,
                         title='试金石 伦理与安全检查报告', author='试金石')
    flow = []
    code_lines = None

    def append_code(lines):
        if not any(line.strip() for line in lines):
            return
        wrapped = []
        max_width = doc.width - 12 - code_style.leftIndent - code_style.rightIndent - 2 * code_style.borderPadding
        def width(value):
            return sum(pdfmetrics.stringWidth(char, 'Courier' if ord(char) < 128 else 'Governance', code_style.fontSize) for char in value)
        for original in lines:
            # Preserve indentation, with a marked visual continuation for very long code lines.
            indent = len(original) - len(original.lstrip(' '))
            rest = original
            while width(rest) > max_width:
                limit, used = 0, 0
                for char in rest:
                    next_width = width(char)
                    if used + next_width > max_width:
                        break
                    limit += 1
                    used += next_width
                at = rest.rfind(' ', 0, limit)
                if at <= indent + 8:
                    at = limit
                wrapped.append(rest[:at])
                rest = ' ' * min(indent + 4, 16) + rest[at:].lstrip(' ')
            wrapped.append(rest)
        # Courier preserves code columns; Chinese comments use the same supported CJK font.
        safe = escape('\n'.join(wrapped))
        safe = re.sub(r'([^\x00-\x7f]+)', lambda match: '<font name="Governance">' + match[0] + '</font>', safe)
        flow.append(XPreformatted(safe, code_style))

    raw_lines = text.splitlines()
    line_index = 0
    while line_index < len(raw_lines):
        raw = raw_lines[line_index]
        line_index += 1
        if re.match(r'^\s*```', raw):
            if code_lines is not None:
                append_code(code_lines)
                code_lines = None
            else:
                code_lines = []
            continue
        if code_lines is not None:
            code_lines.append(raw)
            continue
        if not raw.strip():
            continue
        if raw.strip().startswith('|') and raw.strip().endswith('|') and line_index < len(raw_lines) and table_separator(raw_lines[line_index]):
            rows = [table_cells(raw)]
            line_index += 1
            while line_index < len(raw_lines) and raw_lines[line_index].strip().startswith('|') and raw_lines[line_index].strip().endswith('|'):
                cells = table_cells(raw_lines[line_index])
                if len(cells) != len(rows[0]):
                    break
                rows.append(cells)
                line_index += 1
            count = len(rows[0])
            ratios = {2: [.26, .74], 3: [.22, .22, .56], 4: [.26, .13, .43, .18]}.get(count, [1 / count] * count)
            data = [[Paragraph(inline_text(cell), header_style if row_index == 0 else cell_style) for cell in row] for row_index, row in enumerate(rows)]
            table = LongTable(data, colWidths=[doc.width * ratio for ratio in ratios], repeatRows=1, splitByRow=1, splitInRow=1, hAlign='LEFT')
            table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#eeeae0')),
                ('LINEBELOW', (0, 0), (-1, 0), .7, colors.HexColor('#9b875d')),
                ('LINEBELOW', (0, 1), (-1, -1), .35, colors.HexColor(line)),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('LEFTPADDING', (0, 0), (-1, -1), 8), ('RIGHTPADDING', (0, 0), (-1, -1), 8),
                ('TOPPADDING', (0, 0), (-1, -1), 8), ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
            ]))
            flow.extend([table, Spacer(1, 10)])
            continue
        marker = MARKER.match(raw)
        if marker:
            kind, arg, rest = marker[1], marker[2] or '', raw[marker.end():]
            if kind == 'pagebreak':
                # Start the details on a fresh page only when little room is left.
                flow.append(CondPageBreak(doc.height * 0.4))
            elif kind == 'verdict':
                strong, soft = TONES.get(arg, TONES['amber'])
                cell = Paragraph(inline_text(rest), ParagraphStyle('Verdict', parent=body, fontName='GovernanceBold', fontSize=15, leading=24, textColor=colors.HexColor(strong), spaceAfter=0))
                box = Table([[ '', cell]], colWidths=[6, doc.width - 6])
                box.setStyle(TableStyle([('BACKGROUND', (0, 0), (0, 0), colors.HexColor(strong)), ('BACKGROUND', (1, 0), (1, 0), colors.HexColor(soft)),
                                         ('LEFTPADDING', (1, 0), (1, 0), 14), ('RIGHTPADDING', (1, 0), (1, 0), 14), ('TOPPADDING', (1, 0), (1, 0), 12), ('BOTTOMPADDING', (1, 0), (1, 0), 14),
                                         ('LEFTPADDING', (0, 0), (0, 0), 0), ('RIGHTPADDING', (0, 0), (0, 0), 0), ('VALIGN', (0, 0), (-1, -1), 'MIDDLE')]))
                flow.extend([box, Spacer(1, 12)])
            elif kind == 'stats':
                values = (arg.split(',') + ['0'] * 4)[:4]
                labels = [('高优先级待处理', '#c34638'), ('中优先级待处理', '#a95723'), ('低优先级待处理', '#60717f'), ('已整改并复测', '#1f7a5a')]
                cells = [Paragraph(f'<font size="22" color="{color if value != '0' else '#aab4bd'}"><b>{value}</b></font><br/><font size="9" color="{muted}">{label}</font>',
                                   ParagraphStyle('Stat', parent=body, leading=26, alignment=1, spaceAfter=0)) for value, (label, color) in zip(values, labels)]
                stats = Table([cells], colWidths=[doc.width / 4] * 4)
                stats.setStyle(TableStyle([('BOX', (0, 0), (-1, -1), .5, colors.HexColor(line)), ('INNERGRID', (0, 0), (-1, -1), .5, colors.HexColor(line)),
                                           ('TOPPADDING', (0, 0), (-1, -1), 10), ('BOTTOMPADDING', (0, 0), (-1, -1), 10), ('VALIGN', (0, 0), (-1, -1), 'MIDDLE')]))
                flow.extend([stats, Spacer(1, 12)])
            elif kind == 'item':
                color, label = SEVERITY.get(arg, SEVERITY['medium'])
                item = Paragraph(f'<font color="{color}">■</font> ' + inline_text(rest), ParagraphStyle('GlanceItem', parent=styles[0], fontName='GovernanceBold', fontSize=12, leading=19, spaceBefore=8, spaceAfter=4))
                item.keepWithNext = arg != 'fixed'
                flow.append(item)
            elif kind == 'say':
                fill, color, label = SAY.get(arg, SAY['input'])
                bubble = Paragraph(f'<font color="{color}" size="9"><b>{label}</b></font><br/>' + inline_text(rest), ParagraphStyle('Say', parent=body, fontSize=10.5, leading=17, spaceAfter=0))
                box = Table([[bubble]], colWidths=[doc.width - (0 if arg == 'input' else 24)], hAlign='LEFT' if arg == 'input' else 'RIGHT')
                box.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), colors.HexColor(fill)), ('LEFTPADDING', (0, 0), (-1, -1), 12), ('RIGHTPADDING', (0, 0), (-1, -1), 12),
                                         ('TOPPADDING', (0, 0), (-1, -1), 8), ('BOTTOMPADDING', (0, 0), (-1, -1), 10)]))
                flow.extend([box, Spacer(1, 6 if arg != 'after' else 14)])
            continue
        match = re.match(r'^(#{1,4}) (.*)', raw)
        level, content = (len(match[1]), match[2]) if match else (0, raw)
        severity = MARKER.match(content) if level else None
        badge = ''
        if severity and severity[1] == 'sev':
            color, label = SEVERITY.get(severity[2] or '', SEVERITY['medium'])
            badge = f'<font color="#ffffff" backColor="{color}" size="9">&nbsp;{label}&nbsp;</font>&nbsp;&nbsp;'
            content = content[severity.end():]
        is_evidence = level == 0 and content.startswith('> ')
        if is_evidence:
            content = content[2:]
        if content.startswith('- '):
            content = '• ' + content[2:]
        if level == 2:
            divider = HRFlowable(width='100%', color=colors.HexColor(line))
            divider.keepWithNext = True
            flow.extend([Spacer(1, 5), divider])
        is_source = level == 0 and content.startswith(('官方来源：', '参考来源：', '分析记录：', '要求修订：', '处理记录：', '本节引文', '证据出处：', '引用：', '规范判断：', '对应依据：', '条款要求（核验后的转述）：'))
        is_method = level == 0 and content.startswith('核对主题：')
        is_status = level == 0 and content.startswith(('**优先级：**', '**当前建议：**'))
        style = evidence_style if is_evidence else status_style if is_status else styles[4] if is_method else source if is_source else styles[level]
        # Customer HTML is text; only recognized Markdown produces internal tags.
        safe = badge + inline_text(content)
        paragraph = Paragraph(safe, style)
        # An item heading and its status stay with the following first paragraph.
        # The suggestion ends that group, so it cannot pull the next item onto
        # the same page and move all priorities past a half-empty first page.
        if is_status or level == 0 and (content.startswith(('状态：', '当前状态：', '判断状态：', '本节引文', '核对主题：')) or re.fullmatch(r'[一二三四五六七八九十]+、.{1,24}', content)):
            paragraph.keepWithNext = True
        if level == 0 and (re.match(r'^\*\*证据 E\d+：\*\*', content) or content.startswith(('**范围提示：**', '**分析状态：**', '**负责人复核意见：**', '以下保留当前产品要求与验收方式')) or content.startswith('依据库版本：') and '本次尚无已绑定具体条款' in content):
            paragraph.keepWithNext = True
        flow.append(paragraph)
    if code_lines is not None:
        append_code(code_lines)
    def page(canvas, _):
        canvas.saveState()
        canvas.setFillColor(colors.HexColor(muted)); canvas.setFont('Governance', 9)
        canvas.drawString(48, A4[1] - 30, '试金石  /  面向OPC的智能体伦理与安全审计平台')
        canvas.setStrokeColor(colors.HexColor(line)); canvas.line(48, 39, A4[0] - 48, 39)
        canvas.setFont('Governance', 8.5)
        canvas.drawString(48, 25, '用于开发者自查与审查辅助 · 具体范围见报告')
        canvas.drawRightString(A4[0] - 48, 25, '第 ' + str(canvas.getPageNumber()) + ' 页')
        canvas.restoreState()
    doc.build(flow, onFirstPage=page, onLaterPages=page)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('input', type=Path); p.add_argument('output', type=Path)
    args = p.parse_args()
    render(args.input.read_text(encoding='utf-8'), args.output)
