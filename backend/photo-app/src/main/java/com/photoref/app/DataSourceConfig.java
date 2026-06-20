package com.photoref.app;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;

import javax.sql.DataSource;
import java.nio.file.*;

@Configuration
public class DataSourceConfig {
    @Bean
    DataSource dataSource(@Value("${photo.data-dir:./data}") String configuredDir) throws Exception {
        Path dataDir = Path.of(configuredDir).toAbsolutePath().normalize();
        Files.createDirectories(dataDir);
        HikariConfig config = new HikariConfig();
        config.setDriverClassName("org.sqlite.JDBC");
        config.setJdbcUrl("jdbc:sqlite:" + dataDir.resolve("photo-ref.db") + "?foreign_keys=on");
        config.setMaximumPoolSize(1);
        config.setConnectionInitSql("PRAGMA foreign_keys=ON");
        config.setPoolName("photoref-sqlite");
        return new HikariDataSource(config);
    }
}
