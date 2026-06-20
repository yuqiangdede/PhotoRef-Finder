package com.photoref.app;
public class PhotoNotFoundException extends RuntimeException { public PhotoNotFoundException(String id) { super("作品不存在: " + id); } }
