// Card primitive — DESIGN.md §9.3. Glass pane, 26px radius, 18px padding,
// lit top edge. Composable:
//   <Card>
//     <Card.Head title="…" tools={<…/>} />
//     body
//   </Card>
import './Card.css';

export function Card({ as: Tag = 'section', className = '', children, ...rest }) {
  return (
    <Tag className={`sb-card ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

function CardHead({ title, subtitle, tools, className = '' }) {
  return (
    <header className={`sb-card__head ${className}`}>
      <div className="sb-card__titles">
        {title ? <h2 className="sb-card__title">{title}</h2> : null}
        {subtitle ? <p className="sb-card__subtitle">{subtitle}</p> : null}
      </div>
      {tools ? <div className="sb-card__tools">{tools}</div> : null}
    </header>
  );
}

Card.Head = CardHead;

export default Card;
