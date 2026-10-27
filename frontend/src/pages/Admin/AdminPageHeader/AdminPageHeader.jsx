import React, { useEffect } from 'react'
import styles from './AdminPageHeader.module.scss'
import { PRODUCT_NAME } from '../../../config/brand'

export default function AdminPageHeader({ title, subtitle, children }) {
  useEffect(() => {
    if (title) document.title = `${title} — ${PRODUCT_NAME}`
    return () => { document.title = PRODUCT_NAME }
  }, [title])

  return (
    <div className={styles.header}>
      <div className={styles.left}>
        <h2 className={styles.title}>{title}</h2>
        {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
      </div>
      {children && <div className={styles.actions}>{children}</div>}
    </div>
  )
}
