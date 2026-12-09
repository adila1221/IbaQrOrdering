export type AdminTab = "menu" | "orders" | "tables";

type AdminSideBarProps = {
  activeTab: AdminTab;
  activeOrderCount: number;
  onSelectTab: (tab: AdminTab) => void;
};

export default function AdminSideBar({
  activeTab,
  activeOrderCount,
  onSelectTab,
}: AdminSideBarProps) {
  return (
    <aside className="admin-sidebar">
      <a className="admin-brand" href="/">
        <span className="admin-brand-mark">I</span>
        <span>
          iba<span className="admin-brand-dot">.</span>
        </span>
      </a>

      <p className="sidebar-label">WORKSPACE</p>
      <button
        type="button"
        className={
          activeTab === "menu" ? "sidebar-link selected" : "sidebar-link"
        }
        onClick={() => onSelectTab("menu")}
      >
        <span aria-hidden="true">
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect width="7" height="7" x="3" y="3" rx="1.5" />
            <rect width="7" height="7" x="14" y="3" rx="1.5" />
            <rect width="7" height="7" x="14" y="14" rx="1.5" />
            <rect width="7" height="7" x="3" y="14" rx="1.5" />
          </svg>
        </span>
        Menu management
      </button>
      <button
        type="button"
        className={
          activeTab === "orders" ? "sidebar-link selected" : "sidebar-link"
        }
        onClick={() => onSelectTab("orders")}
      >
        <span aria-hidden="true">
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
            <rect width="6" height="4" x="9" y="3" rx="1" />
            <path d="M9 12h6" />
            <path d="M9 16h4" />
          </svg>
        </span>
        Orders
        {activeOrderCount > 0 && (
          <small className="sidebar-badge">{activeOrderCount}</small>
        )}
      </button>
      <button
        type="button"
        className={
          activeTab === "tables" ? "sidebar-link selected" : "sidebar-link"
        }
        onClick={() => onSelectTab("tables")}
      >
        <span aria-hidden="true">
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect width="5" height="5" x="3" y="3" rx="1" />
            <rect width="5" height="5" x="16" y="3" rx="1" />
            <rect width="5" height="5" x="3" y="16" rx="1" />
            <path d="M21 16h-3a2 2 0 0 0-2 2v3" />
            <path d="M21 21v.01" />
            <path d="M12 7v3a2 2 0 0 1-2 2H7" />
            <path d="M3 12h.01" />
            <path d="M12 3h.01" />
            <path d="M12 16v.01" />
            <path d="M16 12h1" />
            <path d="M21 12v.01" />
            <path d="M12 21v-1" />
          </svg>
        </span>
        Tables &amp; QR
      </button>

      <div className="sidebar-bottom">
        <div className="admin-avatar">A</div>
        <div>
          <strong>Restaurant admin</strong>
          <span>Workspace active</span>
        </div>
      </div>
    </aside>
  );
}
