from pathlib import Path
from openpyxl import load_workbook
p=next(Path(r'C:\Users\hp\AppData\Local\Temp').glob('codex-file-preview-*/*.xlsx'))
print('FILE',p)
wb=load_workbook(p,data_only=True,read_only=False)
for ws in wb.worksheets:
    print('\nSHEET',repr(ws.title),'state=',ws.sheet_state,'dim=',ws.max_row,ws.max_column,'tables=',list(ws.tables.keys()))
    if ws.sheet_state=='visible':
      for row in ws.iter_rows(values_only=True):
        vals=list(row)
        if any(v is not None for v in vals): print(vals)
