import React from 'react';

const labelFor=rows=>rows.map(([label,count])=>label+' '+count).join(', ');
const positiveTotal=rows=>rows.reduce((sum,[,count])=>sum+count,0);
const share=(value,total)=>total>0?100*value/total:0;

// Legend with exact counts, shared by composition and progress charts.
export function ChartLegend({rows,className=''}) {
  return <div className={'chart-legend '+className}>
    {rows.map(([label,count,tone])=><div className="chart-legend-row" key={label}>
      <span><i className={'chart-swatch '+tone}/>{label}</span><b>{count}</b>
    </div>)}
  </div>;
}

// Shows each state as a portion of the same total instead of implying a time series.
export function ProjectDistribution({rows}) {
  const total=positiveTotal(rows);
  return <div className="project-distribution" role="img" aria-label={'Project status: '+labelFor(rows)+'; total '+total}>
    <div className="distribution-total"><strong>{total}</strong><span>Total Projects</span></div>
    <div className="distribution-track" aria-hidden="true">
      {rows.filter(([,value])=>value>0).map(([label,value,tone])=><i key={label} className={'chart-segment '+tone} style={{flexGrow:value,flexBasis:0}}/>)}
    </div>
    <ChartLegend rows={rows}/>
  </div>;
}

// A categorical column chart with a shared zero baseline. All four groups remain
// visible when empty; each count is exact and zero values have zero-height bars.
export function DeadlineColumns({rows}) {
  const max=Math.max(1,...rows.map(([,value])=>value));
  return <div className="deadline-columns" role="img" aria-label={'Pending task deadlines: '+labelFor(rows)}>
    <div className="deadline-plot" aria-hidden="true">
      {rows.map(([label,value,tone,shortLabel])=><div className="deadline-column" key={label}>
        <div className="deadline-column-area">
          <div className="deadline-column-fill" style={{height:share(value,max)+'%'}}>
            <span className="deadline-column-count">{value}</span>
            <i className={'chart-segment '+tone}/>
          </div>
        </div>
        <span className="deadline-column-label" title={label}>{shortLabel||label}</span>
      </div>)}
    </div>
  </div>;
}

// A side-by-side request comparison, using a shared denominator.
export function RequestComparison({rows}) {
  const total=positiveTotal(rows);
  return <div className="request-comparison" role="img" aria-label={'Pending join requests: '+labelFor(rows)+'; total '+total}>
    <div className="distribution-total"><strong>{total}</strong><span>Pending Requests</span></div>
    <div className="request-comparison-grid">
      {rows.map(([label,value,tone])=><div className={'request-stat '+tone} key={label}>
        <strong>{value}</strong><span>{label}</span>
        <div className="request-stat-track"><i className={'chart-segment '+tone} style={{width:share(value,total)+'%'}}/></div>
      </div>)}
    </div>
  </div>;
}
