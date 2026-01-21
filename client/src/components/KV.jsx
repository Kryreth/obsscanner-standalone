export function Kv({ k, v }) {
  return (
    <div className="kv">
      <div className="k">{k}</div>
      <div className="v">{v ?? "-"}</div>
    </div>
  );
}

export default Kv;
