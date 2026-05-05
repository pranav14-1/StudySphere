import React, { useState, useEffect } from 'react';
import { wsService } from '../services/websocket';
import { Activity } from 'lucide-react';

const ActivityFeed = () => {
  const [activities, setActivities] = useState([]);

  useEffect(() => {
    const handleNewDoc = (data) => {
      setActivities(prev => [{ time: new Date(), text: `${data.uploader} uploaded ${data.filename}` }, ...prev].slice(0, 50));
    };

    // We listen to the WebSocket for document uploads
    wsService.on('new_document', handleNewDoc);
    
    return () => {
      wsService.off('new_document', handleNewDoc);
    };
  }, []);

  return (
    <div className="panel" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <h3 style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <Activity size={18} /> Activity Feed
      </h3>
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {activities.length === 0 ? (
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>No recent activity</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {activities.map((act, i) => (
              <div key={i} style={{ fontSize: '0.85rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--primary-brand)', marginRight: '0.5rem', fontSize: '0.75rem', fontWeight: '500' }}>
                  {act.time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                {act.text}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default ActivityFeed;
