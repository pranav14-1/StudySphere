import React from 'react';
import { FileText, Globe } from 'lucide-react';

const CitationCard = ({ source, page }) => {
  const isWeb = source.toLowerCase() === 'web' || source.toLowerCase().includes('web search');
  
  const bgColor = isWeb ? 'rgba(59, 130, 246, 0.15)' : 'rgba(25, 195, 125, 0.15)';
  const color = isWeb ? '#3b82f6' : '#19c37d';
  const borderColor = isWeb ? 'rgba(59, 130, 246, 0.3)' : 'rgba(25, 195, 125, 0.3)';
  const label = isWeb ? 'Web' : page.replace('Page ', '');
  const title = isWeb ? 'Source: Web Search' : `Source: ${source}\nPage: ${page}`;
  
  return (
    <span 
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '0px 4px',
        backgroundColor: bgColor,
        color: color,
        border: `1px solid ${borderColor}`,
        borderRadius: '4px',
        fontSize: '0.6rem',
        fontWeight: '700',
        margin: '0 2px',
        cursor: 'pointer',
        verticalAlign: 'super',
        lineHeight: '1',
        transition: 'all 0.2s ease',
        userSelect: 'none'
      }}
      title={title}
    >
      {isWeb ? <Globe size={8} style={{ marginRight: '2px' }}/> : <FileText size={8} style={{ marginRight: '2px' }}/>}
      {label}
    </span>
  );
};

export default CitationCard;
