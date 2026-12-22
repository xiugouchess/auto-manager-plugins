export function ListPagination({
  page,
  totalPages,
  total,
  itemLabel,
  loading,
  onPageChange,
  onPageSizeChange,
  pageSize,
}: {
  page: number;
  pageSize: number;
  totalPages: number;
  total: number;
  itemLabel: string;
  loading: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  return <div className="list-pagination"><span>共 {total} {itemLabel}</span><label>每页 <select value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))}><option value="20">20</option><option value="50">50</option><option value="100">100</option></select> 条</label><button type="button" disabled={loading || page <= 1} onClick={() => onPageChange(page - 1)}>上一页</button><span>{page} / {Math.max(totalPages, 1)}</span><button type="button" disabled={loading || page >= totalPages} onClick={() => onPageChange(page + 1)}>下一页</button></div>;
}
