import React from 'react';
import { FileText } from 'lucide-react';

const CitationCard = ({ source, page }) => {
  return (
    <span 
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '0px 3px',
        backgroundColor: 'rgba(25, 195, 125, 0.15)', // Faint ChatGPT green
        color: '#19c37d',
        border: '1px solid rgba(25, 195, 125, 0.3)',
        borderRadius: '4px',
        fontSize: '0.55rem',
        fontWeight: '700',
        margin: '0 1px',
        cursor: 'pointer',
        verticalAlign: 'super', // Superscript style
        lineHeight: '1',
        transition: 'all 0.2s ease',
        userSelect: 'none'
      }}
      title={`Source: ${source}\nPage: ${page}`}
    >
      {page.replace('Page ', '')}
    </span>
  );
};

export default CitationCard;
