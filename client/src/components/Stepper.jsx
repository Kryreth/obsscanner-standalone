export default function Stepper({ steps, current }) {
  return (
    <div className="stepper">
      {steps.map((s, i) => (
        <div key={s} className={"step " + (i === current ? "stepOn" : "")}>
          <span className="badge">{i + 1}</span>
          <span>{s}</span>
        </div>
      ))}
    </div>
  );
}
