import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Link2,
  Mail,
  Rss,
  X,
} from "lucide-react";
import { apiClient, type FeedLeadStatus } from "../lib/api";

const errMsg = (e: any) =>
  e?.response?.data?.message || e?.message || "Request failed";
const OPEN_KEY = "aa.feedLeads.open";

/**
 * Hiring posts picked from the LinkedIn home feed. Posts that linked a LinkedIn job were imported into the
 * scanned-jobs list; the ones here need the owner: message the author, email the address, follow the link.
 */
export const FeedLeadsCard: React.FC = () => {
  const qc = useQueryClient();
  const [showHandled, setShowHandled] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // Collapsed by default: a one-line header under the jobs list, remembered per browser.
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      return localStorage.getItem(OPEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setExpanded((v) => {
      try {
        localStorage.setItem(OPEN_KEY, v ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !v;
    });
  };
  const leads = useQuery({
    queryKey: ["feed-leads"],
    queryFn: () => apiClient.feedLeads(),
    refetchInterval: 30000,
    retry: false,
  });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: FeedLeadStatus }) =>
      apiClient.setFeedLead(id, status),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["feed-leads"] }),
    onError: (e) => toast.error(errMsg(e)),
  });
  const open = useMutation({
    mutationFn: (id: string) => apiClient.openFeedLead(id),
    onSuccess: () => toast.success("Opened in the LinkedIn app"),
    onError: (e) => toast.error(errMsg(e)),
  });
  const all = leads.data || [];
  const active = all.filter(
    (l) => l.status === "new" || l.status === "imported",
  );
  const list = showHandled ? all : active;
  if (!all.length) return null;
  return (
    <div
      className="card"
      style={expanded ? undefined : { padding: "10px 14px" }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "12px",
          flexWrap: "wrap",
          marginBottom: expanded ? "8px" : 0,
        }}
      >
        <h3
          role="button"
          tabIndex={0}
          onClick={toggle}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && toggle()}
          title={expanded ? "Collapse" : "Expand"}
          style={{
            fontSize: "15px",
            fontWeight: 600,
            display: "flex",
            alignItems: "center",
            gap: "8px",
            cursor: "pointer",
            userSelect: "none",
          }}
        >
          {expanded ? (
            <ChevronDown size={16} color="var(--text-muted)" />
          ) : (
            <ChevronRight size={16} color="var(--text-muted)" />
          )}
          <Rss size={18} color="var(--brand-light)" /> Feed leads
          <span
            style={{
              fontSize: "12px",
              color: "var(--text-muted)",
              fontWeight: 400,
            }}
          >
            ({active.length} to act on)
          </span>
        </h3>
        {expanded && (
          <label
            style={{
              fontSize: "12px",
              color: "var(--text-secondary)",
              display: "flex",
              gap: "6px",
              alignItems: "center",
            }}
          >
            <input
              type="checkbox"
              checked={showHandled}
              onChange={(e) => setShowHandled(e.target.checked)}
            />{" "}
            show contacted / dismissed
          </label>
        )}
      </div>
      {!expanded ? null : (
        <>
          <div
            style={{
              fontSize: "12px",
              color: "var(--text-muted)",
              marginBottom: "6px",
            }}
          >
            Hiring posts from your home feed without a LinkedIn job behind them.
            Message the author, email the address or follow the link, then mark
            the lead.
          </div>
          {list.length === 0 ? (
            <div className="empty-state" style={{ padding: "12px 0" }}>
              Nothing new from the feed.
            </div>
          ) : (
            list.map((l) => (
              <div
                key={l.id}
                style={{
                  borderTop: "1px solid var(--border)",
                  padding: "10px 0",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>
                      {l.author.name || "Unknown author"}{" "}
                      <span
                        style={{
                          fontWeight: 400,
                          fontSize: "12px",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {l.author.headline}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: "11px",
                        color: "var(--text-muted)",
                        marginTop: "2px",
                        display: "flex",
                        gap: "4px",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      {l.hiringMatches.slice(0, 3).map((h) => (
                        <span
                          key={h}
                          className="aa-chip"
                          style={{ color: "#f59e0b" }}
                        >
                          {h}
                        </span>
                      ))}
                      {l.roleMatches.slice(0, 4).map((r) => (
                        <span
                          key={r}
                          className="aa-chip"
                          style={{ color: "var(--accent-blue)" }}
                        >
                          {r}
                        </span>
                      ))}
                      <span
                        className={`badge ${l.status === "new" ? "badge-pending" : l.status === "imported" ? "badge-viewed" : "badge-applied"}`}
                      >
                        {l.status}
                      </span>
                      <span>
                        · seen {l.timesSeen}× ·{" "}
                        {new Date(l.lastSeenAt).toLocaleString()}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: "12px",
                        color: "var(--text-secondary)",
                        marginTop: "6px",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {openId === l.id
                        ? l.text
                        : `${l.text.slice(0, 260)}${l.text.length > 260 ? "…" : ""}`}
                      {l.text.length > 260 && (
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ marginLeft: "6px" }}
                          onClick={() =>
                            setOpenId(openId === l.id ? null : l.id)
                          }
                        >
                          {openId === l.id ? "less" : "more"}
                        </button>
                      )}
                    </div>
                    {(l.emails.length > 0 || l.externalLinks.length > 0) && (
                      <div
                        style={{
                          fontSize: "12px",
                          marginTop: "6px",
                          display: "flex",
                          gap: "12px",
                          flexWrap: "wrap",
                        }}
                      >
                        {l.emails.map((e) => (
                          <a
                            key={e}
                            href={`mailto:${e}`}
                            style={{
                              display: "inline-flex",
                              gap: "4px",
                              alignItems: "center",
                            }}
                          >
                            <Mail size={12} /> {e}
                          </a>
                        ))}
                        {l.externalLinks.slice(0, 3).map((u) => (
                          <a
                            key={u}
                            href={u}
                            target="_blank"
                            rel="noreferrer"
                            title={u}
                            style={{
                              display: "inline-flex",
                              gap: "4px",
                              alignItems: "center",
                              maxWidth: "280px",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            <Link2 size={12} /> {u.replace(/^https?:\/\//, "")}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  <div style={{ whiteSpace: "nowrap" }}>
                    <button
                      className="btn btn-ghost btn-sm"
                      title="Open the author (or the post) in the LinkedIn app"
                      onClick={() => open.mutate(l.id)}
                    >
                      <ExternalLink size={14} />
                    </button>
                    {l.status !== "contacted" && (
                      <button
                        className="btn btn-ghost btn-sm"
                        title="Mark as contacted"
                        onClick={() =>
                          setStatus.mutate({ id: l.id, status: "contacted" })
                        }
                      >
                        <Check size={14} />
                      </button>
                    )}
                    {l.status !== "dismissed" && (
                      <button
                        className="btn btn-ghost btn-sm"
                        title="Dismiss"
                        onClick={() =>
                          setStatus.mutate({ id: l.id, status: "dismissed" })
                        }
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </>
      )}
    </div>
  );
};
