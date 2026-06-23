package com.photoref.app;

import com.photoref.metadata.PhotoRecord;

record DuplicatePhotoCandidate(PhotoRecord record, PhotoListItem item, float[] imageVector) {}
