"""Independent interoperability fixtures, authored with openpyxl 3.1.5.
Run: python tests/fixtures/spreadsheet/generate.py
The four formula cache values are inserted directly into the OOXML package because
openpyxl deliberately does not calculate formulas or write cached results.
"""
from pathlib import Path
from datetime import datetime
from io import BytesIO
from zipfile import ZipFile, ZIP_DEFLATED
import re
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.chart import BarChart, Reference
from openpyxl.utils.datetime import CALENDAR_MAC_1904

folder = Path(__file__).parent
wb = Workbook()
ws = wb.active
ws.title = '采购清单'
ws.append(['品名', '单价', '数量', '金额', '日期', '备注'])
ws.append(['纸张', 12.5, 4, '=B2*C2', datetime(2025, 3, 8), '第一行\n第二行'])
ws.append(['钢笔', 18, 3, '=ROUND(B3*C3,2)', datetime(2025, 3, 9), '=这是普通文本'])
ws['F3'].data_type = 's'
ws['A5'] = '合并标题'
ws.merge_cells('A5:C5')
ws['D5'] = '=SUM(D2:D3)'
ws['E5'] = '=UNSUPPORTED_CUSTOM(7)'
ws['F5'] = '00123'
ws['A1'].font = Font(name='Arial', bold=True, italic=True, underline='single', color='FF123456')
ws['A1'].fill = PatternFill('solid', fgColor='FFF1D26D')
ws['A1'].alignment = Alignment(horizontal='center', wrap_text=True)
ws['B2'].number_format = '¥#,##0.00'
ws['D2'].number_format = '0.00'
ws['E2'].number_format = 'yyyy-mm-dd'
ws['E3'].number_format = 'yyyy-mm-dd'
ws['F2'].alignment = Alignment(wrap_text=True)
ws['G7'].fill = PatternFill('solid', fgColor='FF00FF00')
ws['G7'].font = Font(bold=True)
ws['B1'].border = Border(bottom=Side(style='thin', color='FF000000'))
ws.column_dimensions['A'].width = 22
ws.row_dimensions[2].height = 36
ws.freeze_panes = 'A2'
ws.auto_filter.ref = 'A1:F3'
chart = BarChart()
chart.add_data(Reference(ws, min_col=3, min_row=1, max_row=3), titles_from_data=True)
ws.add_chart(chart, 'I2')
ws2 = wb.create_sheet('说明 表')
ws2['A1'] = '<img src=x onerror=alert(1)>'
ws2['B1'] = "='采购清单'!D5"
ws2['A2'] = '中文 WPS / Excel'
wb.active = 1
buffer = BytesIO()
wb.save(buffer)
with ZipFile(BytesIO(buffer.getvalue())) as src, ZipFile(folder / 'independent.xlsx', 'w', ZIP_DEFLATED) as dst:
    for entry in src.infolist():
        data = src.read(entry.filename)
        if entry.filename == 'xl/worksheets/sheet1.xml':
            xml = data.decode('utf-8')
            for addr, value in [('D2', '50'), ('D3', '54'), ('D5', '104'), ('E5', '77')]:
                pattern = rf'(<c\b[^>]*\br="{addr}"[^>]*>.*?<f[^>]*>.*?</f>)<v>.*?</v>'
                xml = re.sub(pattern, lambda m: m.group(1) + f'<v>{value}</v>', xml)
            data = xml.encode('utf-8')
        dst.writestr(entry, data)
mac = Workbook()
mac.epoch = CALENDAR_MAC_1904
mac.active['A1'] = datetime(2025, 3, 8)
mac.active['A1'].number_format = 'yyyy-mm-dd'
mac.active['B1'] = 123
mac.save(folder / 'date1904.xlsx')
print('Created independent.xlsx and date1904.xlsx with openpyxl')
